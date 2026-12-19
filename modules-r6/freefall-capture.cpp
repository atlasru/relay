// Relay Freefall capture helper (Windows Graphics Capture + WIC).
// One explicit HWND or previously user-selected local raster file.
// No desktop source, keyboard, mouse, audio, or file writes.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <dwmapi.h>
#include <d3d11.h>
#include <dxgi.h>
#include <wincodec.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>
#include <winrt/Windows.Graphics.DirectX.h>
#include <fcntl.h>
#include <io.h>
#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <cwctype>
#include <limits>
#include <memory>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

using namespace winrt;
using namespace winrt::Windows::Graphics::Capture;
using namespace winrt::Windows::Graphics::DirectX;
using namespace winrt::Windows::Graphics::DirectX::Direct3D11;

namespace {
struct CloseHandleOnce { void operator()(void* value) const noexcept { if (value) CloseHandle(value); } };
using Handle = std::unique_ptr<void, CloseHandleOnce>;
constexpr size_t MaxWindows = 100;
constexpr uint32_t MaxPixels = 16'000'000;
constexpr size_t MaxImage = 3u << 20;
constexpr wchar_t Version[] = L"relay-wgc-2";
constexpr uint32_t FrameTimeoutMs = 3400;
constexpr DWORD MaxSourceFile = 5u << 20;
constexpr size_t MaxFileJpeg = 899'970;
struct Window {
  HWND hwnd;
  DWORD pid, thread;
  uint64_t creation, tag;
  std::wstring name, title;
  Handle process;
};

uint64_t number(std::wstring_view s, unsigned base) {
  if (s.empty() || s.size() > 20) throw std::invalid_argument("target");
  uint64_t result = 0;
  for (auto c : s) {
    unsigned digit = c >= L'0' && c <= L'9' ? c - L'0' : c >= L'a' && c <= L'f' ? c - L'a' + 10 : 255;
    if (digit >= base || result > (std::numeric_limits<uint64_t>::max() - digit) / base) throw std::invalid_argument("target");
    result = result * base + digit;
  }
  if (!result) throw std::invalid_argument("target");
  return result;
}
std::string hex(uint64_t n) {
  std::ostringstream os;
  os << std::hex << n;
  return os.str();
}
std::string utf8(std::wstring_view s) {
  if (s.empty()) return {};
  const int count = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, s.data(), static_cast<int>(s.size()), nullptr, 0, nullptr, nullptr);
  if (!count) return {};
  std::string out(static_cast<size_t>(count), '\0');
  if (WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, s.data(), static_cast<int>(s.size()), out.data(), count, nullptr, nullptr) != count) return {};
  return out;
}
std::string json(std::wstring_view s) {
  std::string out = "\"";
  for (const unsigned char c : utf8(s)) {
    if (c == '"' || c == '\\') { out.push_back('\\'); out.push_back(static_cast<char>(c)); }
    else if (c >= 32) out.push_back(static_cast<char>(c));
  }
  return out + "\"";
}
bool deny(std::wstring value) {
  std::transform(value.begin(), value.end(), value.begin(), [](wchar_t c) { return static_cast<wchar_t>(std::towlower(c)); });
  // Do not list shell/system hosts, system credentials, terminal processes or Relay.
  if (value == L"relay.exe" || value.rfind(L"relay-", 0) == 0) return true;
  for (std::wstring_view entry : { L"applicationframehost.exe", L"explorer.exe", L"shellexperiencehost.exe",
        L"startmenuexperiencehost.exe", L"searchhost.exe", L"searchapp.exe", L"textinputhost.exe",
        L"dwm.exe", L"winlogon.exe", L"logonui.exe", L"lockapp.exe", L"consent.exe",
        L"credentialuibroker.exe", L"securityhealthsystray.exe", L"securityhealthhost.exe",
        L"taskmgr.exe", L"openwith.exe", L"msedgewebview2.exe",
        L"windowsterminal.exe", L"openconsole.exe", L"conhost.exe", L"cmd.exe", L"pwsh.exe",
        L"powershell.exe", L"chatgpt.exe", L"codex.exe", L"keepass.exe", L"keepassxc.exe",
        L"1password.exe", L"bitwarden.exe" }) {
    if (value == entry) return true;
  }
  return false;
}
bool protected_window(HWND hwnd) {
  DWORD affinity = 0;
  // WGC enforces Windows capture protection independently; never use PrintWindow/BitBlt fallback.
  if (GetWindowDisplayAffinity(hwnd, &affinity)) return affinity != 0;
  return (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_LAYERED) != 0;
}
std::unique_ptr<Window> inspect(HWND hwnd) {
  if (!hwnd || !IsWindow(hwnd) || !IsWindowVisible(hwnd) || IsIconic(hwnd) || GetAncestor(hwnd, GA_ROOT) != hwnd
      || GetWindow(hwnd, GW_OWNER) || hwnd == GetDesktopWindow() || hwnd == GetShellWindow()
      || (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)) || protected_window(hwnd))
    return {};
  DWORD cloaked = 0;
  if (FAILED(DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))) || cloaked) return {};
  DWORD pid = 0, session = 0, caller = 0;
  const DWORD thread = GetWindowThreadProcessId(hwnd, &pid);
  if (!thread || !pid || pid == GetCurrentProcessId()
      || !ProcessIdToSessionId(pid, &session) || !ProcessIdToSessionId(GetCurrentProcessId(), &caller)
      || session == 0 || session != caller) return {};
  Handle proc{ OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, pid) };
  if (!proc || WaitForSingleObject(proc.get(), 0) != WAIT_TIMEOUT) return {};
  FILETIME createTime{}, exitTime{}, kernelTime{}, userTime{};
  if (!GetProcessTimes(proc.get(), &createTime, &exitTime, &kernelTime, &userTime)) return {};
  const auto creation = (static_cast<uint64_t>(createTime.dwHighDateTime) << 32) | createTime.dwLowDateTime;
  wchar_t image[1024] = {};
  DWORD length = static_cast<DWORD>(sizeof(image) / sizeof(*image));
  if (!QueryFullProcessImageNameW(proc.get(), 0, image, &length)) return {};
  std::wstring filename(image, length);
  const auto slash = filename.find_last_of(L"\\/");
  if (slash != std::wstring::npos) filename.erase(0, slash + 1);
  if (filename.empty() || filename.size() > 100 || deny(filename)) return {};
  wchar_t rawTitle[512] = {}, cls[256] = {};
  const auto tn = GetWindowTextW(hwnd, rawTitle, static_cast<int>(sizeof(rawTitle) / sizeof(*rawTitle)));
  const auto cn = GetClassNameW(hwnd, cls, static_cast<int>(sizeof(cls) / sizeof(*cls)));
  if (tn < 1 || cn < 1) return {};
  DWORD finalPid = 0;
  if (GetWindowThreadProcessId(hwnd, &finalPid) != thread || finalPid != pid) return {};
  // Additional change detection, not a cryptographic identity: exact HWND+TID+PID+birth also required.
  uint64_t tag = 14695981039346656037ull;
  const auto mix = [&](wchar_t c) { tag ^= static_cast<uint16_t>(c); tag *= 1099511628211ull; };
  for (int i = 0; i < cn; ++i) mix(cls[i]);
  mix(L'\0');
  for (int i = 0; i < tn; ++i) mix(rawTitle[i]);
  if (!tag) tag = 1;
  return std::make_unique<Window>(Window{
    hwnd, pid, thread, creation, tag, std::move(filename), std::wstring(rawTitle, tn), std::move(proc)
  });
}
bool is_input_desktop() {
  const auto desktop = OpenInputDesktop(0, FALSE, DESKTOP_READOBJECTS);
  if (!desktop) return false;
  const auto here = GetThreadDesktop(GetCurrentThreadId());
  wchar_t expected[96] = {}, current[96] = {};
  const bool same = here && GetUserObjectInformationW(desktop, UOI_NAME, expected, sizeof(expected), nullptr)
      && GetUserObjectInformationW(here, UOI_NAME, current, sizeof(current), nullptr)
      && _wcsicmp(expected, L"Default") == 0 && _wcsicmp(current, expected) == 0;
  CloseDesktop(desktop);
  return same;
}
bool same_window(const Window& held) {
  // Retaining the process handle pins that process lifetime; window and title
  // are still rechecked before StartCapture and after collecting the frame.
  if (WaitForSingleObject(held.process.get(), 0) != WAIT_TIMEOUT || !is_input_desktop()) return false;
  auto now = inspect(held.hwnd);
  return now && now->pid == held.pid && now->thread == held.thread &&
         now->creation == held.creation && now->tag == held.tag;
}
BOOL CALLBACK list_window(HWND hwnd, LPARAM pointer) noexcept {
  auto& windows = *reinterpret_cast<std::vector<std::unique_ptr<Window>>*>(pointer);
  try {
    auto entry = inspect(hwnd);
    if (entry) windows.push_back(std::move(entry));
  } catch (...) {}
  return windows.size() < MaxWindows;
}
void describe(const Window& window, std::string& out) {
  out += "{\"handle\":\"" + hex(reinterpret_cast<uintptr_t>(window.hwnd)) + "\",\"creation\":\"" + std::to_string(window.creation)
      + "\",\"tag\":\"" + hex(window.tag) + "\",\"pid\":" + std::to_string(window.pid)
      + ",\"thread\":" + std::to_string(window.thread) + ",\"process\":" + json(window.name)
      + ",\"title\":" + json(window.title) + "}";
}
std::vector<uint8_t> jpeg(const uint8_t* pixels, UINT width, UINT height, UINT stride,
                          UINT maxSide = 1600, float quality = .88f) {
  winrt::com_ptr<IWICImagingFactory> factory;
  winrt::check_hresult(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(factory.put())));
  winrt::com_ptr<IWICBitmap> bitmap;
  winrt::check_hresult(factory->CreateBitmapFromMemory(width, height, GUID_WICPixelFormat32bppBGRA, stride, stride*height,
      const_cast<BYTE*>(pixels), bitmap.put()));
  winrt::com_ptr<IWICBitmapSource> source = bitmap.as<IWICBitmapSource>();
  winrt::com_ptr<IWICBitmapScaler> scaler;
  const auto longest = (std::max)(width, height);
  if (longest > maxSide) {
    width = (std::max)(1u, width * maxSide / longest);
    height = (std::max)(1u, height * maxSide / longest);
    winrt::check_hresult(factory->CreateBitmapScaler(scaler.put()));
    winrt::check_hresult(scaler->Initialize(source.get(), width, height, WICBitmapInterpolationModeHighQualityCubic));
    source = scaler.as<IWICBitmapSource>();
  }
  winrt::com_ptr<IWICFormatConverter> convert;
  winrt::check_hresult(factory->CreateFormatConverter(convert.put()));
  winrt::check_hresult(convert->Initialize(source.get(), GUID_WICPixelFormat24bppBGR, WICBitmapDitherTypeNone, nullptr, 0.0, WICBitmapPaletteTypeCustom));
  winrt::com_ptr<IStream> stream;
  winrt::check_hresult(CreateStreamOnHGlobal(nullptr, TRUE, stream.put()));
  winrt::com_ptr<IWICBitmapEncoder> encoder;
  winrt::check_hresult(factory->CreateEncoder(GUID_ContainerFormatJpeg, nullptr, encoder.put()));
  winrt::check_hresult(encoder->Initialize(stream.get(), WICBitmapEncoderNoCache));
  winrt::com_ptr<IWICBitmapFrameEncode> frame;
  winrt::com_ptr<IPropertyBag2> properties;
  winrt::check_hresult(encoder->CreateNewFrame(frame.put(), properties.put()));
  if (properties) {
    PROPBAG2 option{};
    option.pstrName = const_cast<LPOLESTR>(L"ImageQuality");
    VARIANT value{};
    value.vt = VT_R4;
    value.fltVal = quality;
    winrt::check_hresult(properties->Write(1, &option, &value));
  }
  winrt::check_hresult(frame->Initialize(properties.get()));
  winrt::check_hresult(frame->SetSize(width, height));
  WICPixelFormatGUID format = GUID_WICPixelFormat24bppBGR;
  winrt::check_hresult(frame->SetPixelFormat(&format));
  if (!IsEqualGUID(format, GUID_WICPixelFormat24bppBGR)) throw std::runtime_error("format");
  winrt::check_hresult(frame->WriteSource(convert.get(), nullptr));
  winrt::check_hresult(frame->Commit());
  winrt::check_hresult(encoder->Commit());
  STATSTG stat{};
  winrt::check_hresult(stream->Stat(&stat, STATFLAG_NONAME));
  if (!stat.cbSize.QuadPart || stat.cbSize.QuadPart > MaxImage) throw std::runtime_error("image");
  std::vector<uint8_t> data(static_cast<size_t>(stat.cbSize.QuadPart));
  LARGE_INTEGER zero{};
  winrt::check_hresult(stream->Seek(zero, STREAM_SEEK_SET, nullptr));
  ULONG received = 0;
  winrt::check_hresult(stream->Read(data.data(), static_cast<ULONG>(data.size()), &received));
  if (received != data.size()) throw std::runtime_error("image");
  return data;
}

enum class Raster { png, jpeg };
struct ImagePathError {};
struct ImageContentError {};

Raster screen_file_name(const std::wstring& name) {
  if (name.size() < 7 || name.size() > 320 || name[1] != L':' || name[2] != L'\\' ||
      !((name[0]>=L'A' && name[0]<=L'Z') || (name[0]>=L'a' && name[0]<=L'z'))) throw ImagePathError{};
  for (size_t i=3;i<name.size();++i) {
    const wchar_t c=name[i];
    if (c<32 || (c>=127 && c<=159) || c==L':' || c==L'/' || c==L'?' || c==L'*' ||
        c==L'<' || c==L'>' || c==L'|' || c==L'"' || c==0x061c || c==0x200e || c==0x200f ||
        (c>=0x2028 && c<=0x202e) || (c>=0x2066 && c<=0x2069) || c==0xfeff) throw ImagePathError{};
  }
  size_t at=3;
  for (;;) {
    auto separator=name.find(L'\\',at);
    auto width=(separator==std::wstring::npos?name.size():separator)-at;
    if (!width || name[at+width-1]==L'.' || name[at+width-1]==L' ') throw ImagePathError{};
    if (separator==std::wstring::npos) break;
    at=separator+1;
  }
  const auto drive=GetDriveTypeW(name.substr(0,3).c_str());
  if(drive!=DRIVE_FIXED && drive!=DRIVE_REMOVABLE && drive!=DRIVE_RAMDISK && drive!=DRIVE_CDROM) throw ImagePathError{};
  auto ext=name.substr(name.rfind(L'.')==std::wstring::npos ? name.size() : name.rfind(L'.'));
  std::transform(ext.begin(),ext.end(),ext.begin(),[](wchar_t c){return static_cast<wchar_t>(std::towlower(c));});
  if(ext==L".png")return Raster::png;
  if(ext==L".jpg" || ext==L".jpeg")return Raster::jpeg;
  throw ImagePathError{};
}

constexpr DWORD InvalidRasterAttrs = FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DEVICE |
    FILE_ATTRIBUTE_OFFLINE | 0x00040000u /* RECALL_ON_OPEN */ | 0x00400000u /* RECALL_ON_DATA_ACCESS */;

Handle image_handle(const std::wstring& name, bool directory, bool read) {
  // No share-write or share-delete; keep ancestor handles alive to prevent path swaps.
  const DWORD access=FILE_READ_ATTRIBUTES|(directory?FILE_LIST_DIRECTORY:0)|(read?GENERIC_READ:0);
  const auto raw=CreateFileW(name.c_str(),access,FILE_SHARE_READ,nullptr,
      OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT|(directory?FILE_FLAG_BACKUP_SEMANTICS:0),nullptr);
  if(raw==INVALID_HANDLE_VALUE)throw ImagePathError{};
  Handle file{raw};
  FILE_ATTRIBUTE_TAG_INFO attributes{};
  if(GetFileType(raw)!=FILE_TYPE_DISK ||
      !GetFileInformationByHandleEx(raw,FileAttributeTagInfo,&attributes,sizeof(attributes)) ||
      (attributes.FileAttributes&InvalidRasterAttrs) ||
      (!!(attributes.FileAttributes&FILE_ATTRIBUTE_DIRECTORY)!=directory))throw ImagePathError{};
  return file;
}

std::string image_stamp(HANDLE file, DWORD& size) {
  FILE_ID_INFO id{};
  FILE_BASIC_INFO basic{};
  FILE_STANDARD_INFO info{};
  if(!GetFileInformationByHandleEx(file,FileIdInfo,&id,sizeof(id)) ||
      !GetFileInformationByHandleEx(file,FileBasicInfo,&basic,sizeof(basic)) ||
      !GetFileInformationByHandleEx(file,FileStandardInfo,&info,sizeof(info)) ||
      info.DeletePending || info.Directory || info.EndOfFile.QuadPart<=0 || info.EndOfFile.QuadPart>MaxSourceFile ||
      (basic.FileAttributes&InvalidRasterAttrs))throw ImagePathError{};
  size=static_cast<DWORD>(info.EndOfFile.QuadPart);
  constexpr char digits[]="0123456789abcdef";
  std::string fileid;
  for(const auto b:id.FileId.Identifier){fileid+=digits[b>>4];fileid+=digits[b&15];}
  return hex(id.VolumeSerialNumber)+"."+fileid+"."+hex(basic.CreationTime.QuadPart)+"."+
      hex(basic.LastWriteTime.QuadPart)+"."+hex(basic.ChangeTime.QuadPart)+"."+hex(size);
}

struct ApprovedImage {
  Raster raster;
  std::vector<Handle> ancestors;
  Handle file;
  DWORD size{};
  std::string stamp;
};

ApprovedImage open_image(const std::wstring& name, bool read) {
  ApprovedImage out{screen_file_name(name)};
  const auto absolute=L"\\\\?\\"+name;
  // Use device namespace only after validating the exact local DOS path character by character.
  out.ancestors.push_back(image_handle(absolute.substr(0,7),true,false));
  for (size_t next=absolute.find(L'\\',7);next!=std::wstring::npos;next=absolute.find(L'\\',next+1)) {
    out.ancestors.push_back(image_handle(absolute.substr(0,next),true,false));
  }
  out.file=image_handle(absolute,false,read);
  wchar_t resolved[400]={};
  const auto len=GetFinalPathNameByHandleW(out.file.get(),resolved,static_cast<DWORD>(std::size(resolved)),
      FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
  if(!len || len>=std::size(resolved) ||
      CompareStringOrdinal(absolute.c_str(),static_cast<int>(absolute.size()),resolved,static_cast<int>(len),TRUE)!=CSTR_EQUAL) {
    throw ImagePathError{};
  }
  out.stamp=image_stamp(out.file.get(),out.size);
  return out;
}

std::vector<uint8_t> encode_screen_file(ApprovedImage& input) {
  std::vector<uint8_t> bytes(input.size);
  DWORD total=0;
  while(total<input.size) {
    DWORD got=0;
    if(!ReadFile(input.file.get(),bytes.data()+total,input.size-total,&got,nullptr) || !got)throw ImagePathError{};
    total+=got;
  }
  DWORD after=0;
  if(image_stamp(input.file.get(),after)!=input.stamp || after!=total)throw ImagePathError{};
  static constexpr uint8_t PngMagic[]{137,80,78,71,13,10,26,10};
  const bool png=bytes.size()>=24 && std::equal(std::begin(PngMagic),std::end(PngMagic),bytes.begin());
  const bool jpg=bytes.size()>=6 && bytes[0]==0xff && bytes[1]==0xd8 && bytes[2]==0xff &&
      bytes[bytes.size()-2]==0xff && bytes.back()==0xd9;
  if(input.raster==Raster::png?!png:!jpg)throw ImageContentError{};

  // Instantiate only Microsoft's PNG or JPEG decoder. Output is encoded from pixels, not original bytes or metadata.
  winrt::com_ptr<IWICImagingFactory> factory;
  winrt::check_hresult(CoCreateInstance(CLSID_WICImagingFactory,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(factory.put())));
  winrt::com_ptr<IWICStream> stream;
  winrt::check_hresult(factory->CreateStream(stream.put()));
  winrt::check_hresult(stream->InitializeFromMemory(bytes.data(),static_cast<DWORD>(bytes.size())));
  winrt::com_ptr<IWICBitmapDecoder> decoder;
  const auto& clsid=input.raster==Raster::png?CLSID_WICPngDecoder:CLSID_WICJpegDecoder;
  winrt::check_hresult(CoCreateInstance(clsid,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(decoder.put())));
  winrt::check_hresult(decoder->Initialize(stream.get(),WICDecodeMetadataCacheOnDemand));
  UINT count=0;
  winrt::check_hresult(decoder->GetFrameCount(&count));
  if(count!=1)throw ImageContentError{};
  winrt::com_ptr<IWICBitmapFrameDecode> frame;
  winrt::check_hresult(decoder->GetFrame(0,frame.put()));
  UINT width=0,height=0;
  winrt::check_hresult(frame->GetSize(&width,&height));
  if(!width || !height || width>8192 || height>8192 || static_cast<uint64_t>(width)*height>MaxPixels)throw ImageContentError{};

  winrt::com_ptr<IWICBitmapSource> source=frame.as<IWICBitmapSource>();
  winrt::com_ptr<IWICBitmapFlipRotator> rotated;
  winrt::com_ptr<IWICMetadataQueryReader> meta;
  // Preserve display orientation from JPEG, but forward no EXIF or other metadata.
  if(input.raster==Raster::jpeg && SUCCEEDED(frame->GetMetadataQueryReader(meta.put()))) {
    PROPVARIANT tag{};
    const auto hr=meta->GetMetadataByName(L"/app1/ifd/{ushort=274}",&tag);
    const unsigned orientation=SUCCEEDED(hr)&&tag.vt==VT_UI2?tag.uiVal:1;
    PropVariantClear(&tag);
    constexpr unsigned transforms[]{0,0,WICBitmapTransformFlipHorizontal,WICBitmapTransformRotate180,
      WICBitmapTransformFlipVertical,WICBitmapTransformRotate90|WICBitmapTransformFlipHorizontal,
      WICBitmapTransformRotate90,WICBitmapTransformRotate270|WICBitmapTransformFlipHorizontal,WICBitmapTransformRotate270};
    if(orientation>=2 && orientation<=8) {
      winrt::check_hresult(factory->CreateBitmapFlipRotator(rotated.put()));
      winrt::check_hresult(rotated->Initialize(source.get(),static_cast<WICBitmapTransformOptions>(transforms[orientation])));
      source=rotated.as<IWICBitmapSource>();
      winrt::check_hresult(source->GetSize(&width,&height));
    }
  }
  std::vector<uint8_t> pixels(static_cast<size_t>(width)*height*4);
  winrt::com_ptr<IWICFormatConverter> convert;
  winrt::check_hresult(factory->CreateFormatConverter(convert.put()));
  winrt::check_hresult(convert->Initialize(source.get(),GUID_WICPixelFormat32bppBGRA,WICBitmapDitherTypeNone,nullptr,0,WICBitmapPaletteTypeCustom));
  winrt::check_hresult(convert->CopyPixels(nullptr,width*4,static_cast<UINT>(pixels.size()),pixels.data()));
  // Flatten transparent pixels to white without exposing concealed RGB values.
  for(size_t i=0;i<pixels.size();i+=4) if(pixels[i+3]!=255) {
    const auto alpha=static_cast<unsigned>(pixels[i+3]);
    for(size_t c=0;c<3;++c)pixels[i+c]=static_cast<uint8_t>((pixels[i+c]*alpha + 255*(255-alpha) + 127)/255);
    pixels[i+3]=255;
  }
  for(const auto maxSide:{1600u,1280u,960u,640u}) {
    auto result=jpeg(pixels.data(),width,height,width*4,maxSide,maxSide>1280?.84f:.76f);
    if(result.size()<=MaxFileJpeg)return result;
  }
  throw ImageContentError{};
}

std::vector<uint8_t> snapshot(const Window& window) {
  if (!same_window(window) || !GraphicsCaptureSession::IsSupported()) throw std::runtime_error("unavailable");
  const auto interop = get_activation_factory<GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
  GraphicsCaptureItem item{nullptr};
  winrt::check_hresult(interop->CreateForWindow(window.hwnd, winrt::guid_of<GraphicsCaptureItem>(), winrt::put_abi(item)));
  const auto size = item.Size();
  if (size.Width < 80 || size.Height < 48 || size.Width > 8192 || size.Height > 8192
      || static_cast<uint64_t>(size.Width) * size.Height > MaxPixels) throw std::runtime_error("size");
  winrt::com_ptr<ID3D11Device> d3d;
  winrt::com_ptr<ID3D11DeviceContext> context;
  auto hr = D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
      nullptr, 0, D3D11_SDK_VERSION, d3d.put(), nullptr, context.put());
  if (FAILED(hr)) {
    d3d = nullptr;
    context = nullptr;
    winrt::check_hresult(D3D11CreateDevice(nullptr, D3D_DRIVER_TYPE_WARP, nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
      nullptr, 0, D3D11_SDK_VERSION, d3d.put(), nullptr, context.put()));
  }
  winrt::com_ptr<::IInspectable> d3dInspectable;
  winrt::check_hresult(CreateDirect3D11DeviceFromDXGIDevice(d3d.as<IDXGIDevice>().get(), d3dInspectable.put()));
  auto device = d3dInspectable.as<IDirect3DDevice>();
  auto pool = Direct3D11CaptureFramePool::CreateFreeThreaded(device, DirectXPixelFormat::B8G8R8A8UIntNormalized, 1, size);
  auto session = pool.CreateCaptureSession(item);
  // Do not disable or hide the Windows capture border. Never capture the cursor.
  try { session.IsCursorCaptureEnabled(false); } catch (...) {}
  const auto allowed = std::shared_ptr<void>(CreateEventW(nullptr, FALSE, FALSE, nullptr), CloseHandleOnce{});
  if (!allowed) throw std::runtime_error("event");
  const auto arrival = pool.FrameArrived(winrt::auto_revoke, [allowed](const auto&, const auto&) noexcept { SetEvent(allowed.get()); });
  if (!same_window(window)) throw std::runtime_error("target");
  session.StartCapture();
  Direct3D11CaptureFrame image{nullptr};
  const auto until = GetTickCount64() + FrameTimeoutMs;
  while (!image && GetTickCount64() < until) {
    const auto now = GetTickCount64();
    const auto remaining = now < until ? static_cast<DWORD>(until - now) : 0u;
    if (WaitForSingleObject(allowed.get(), remaining) != WAIT_OBJECT_0) break;
    image = pool.TryGetNextFrame();
  }
  if (!image || !same_window(window)) throw std::runtime_error("frame");
  const auto content = image.ContentSize();
  if (content.Width != size.Width || content.Height != size.Height) throw std::runtime_error("resize");
  auto access = image.Surface().as<::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();
  winrt::com_ptr<ID3D11Texture2D> texture;
  winrt::check_hresult(access->GetInterface(IID_PPV_ARGS(texture.put())));
  D3D11_TEXTURE2D_DESC desc{};
  texture->GetDesc(&desc);
  if (desc.Width != static_cast<UINT>(size.Width) || desc.Height != static_cast<UINT>(size.Height)
      || desc.Format != DXGI_FORMAT_B8G8R8A8_UNORM || desc.MipLevels != 1 || desc.ArraySize != 1
      || desc.SampleDesc.Count != 1) throw std::runtime_error("texture");
  desc.Usage = D3D11_USAGE_STAGING;
  desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  desc.BindFlags = 0;
  desc.MiscFlags = 0;
  winrt::com_ptr<ID3D11Texture2D> staging;
  winrt::check_hresult(d3d->CreateTexture2D(&desc, nullptr, staging.put()));
  context->CopyResource(staging.get(), texture.get());
  D3D11_MAPPED_SUBRESOURCE mapped{};
  winrt::check_hresult(context->Map(staging.get(), 0, D3D11_MAP_READ, 0, &mapped));
  struct Unmap {
    ID3D11DeviceContext* context;
    ID3D11Texture2D* staging;
    ~Unmap(){ context->Unmap(staging, 0); }
  } unmap{context.get(), staging.get()};
  if (!mapped.pData || mapped.RowPitch < desc.Width * 4 ||
      static_cast<uint64_t>(mapped.RowPitch) * desc.Height > 100u * 1024 * 1024) throw std::runtime_error("size");
  const auto pixels = static_cast<const uint8_t*>(mapped.pData);
  bool found = false;
  for (UINT y=0; y<desc.Height && !found; y += (std::max)(1u, desc.Height / 128)) {
    for (UINT x=0; x<desc.Width; x += (std::max)(1u, desc.Width / 128)) {
      const auto px = pixels + static_cast<size_t>(y) * mapped.RowPitch + x * 4;
      if ((px[0] | px[1] | px[2]) != 0) {found=true; break;}
    }
  }
  if (!found || !same_window(window)) throw std::runtime_error("blank");
  // Only copied staging data is read below; promptly terminate WGC.
  image.Close();
  session.Close();
  pool.Close();
  auto result = jpeg(pixels, desc.Width, desc.Height, mapped.RowPitch);
  if (!same_window(window)) throw std::runtime_error("target");
  return result;
}
std::unique_ptr<Window> rebind(wchar_t** argv) {
  const auto raw = number(argv[2],16);
  if (raw > std::numeric_limits<uintptr_t>::max()) return {};
  const auto pid = number(argv[3],10), thread = number(argv[4],10), creation = number(argv[5],10), tag = number(argv[6],16);
  auto window = inspect(reinterpret_cast<HWND>(static_cast<uintptr_t>(raw)));
  if (!window || window->pid != pid || window->thread != thread || window->creation != creation || window->tag != tag) return {};
  return window;
}
} // namespace

int wmain(int argc, wchar_t** argv) {
  _setmode(_fileno(stdout), _O_BINARY);
  try {
    if (argc == 2 && std::wstring_view(argv[1]) == L"version") {
      const auto info = utf8(Version);
      fwrite(info.data(), 1, info.size(), stdout);
      return 0;
    }
    if(argc==3 && std::wstring_view(argv[1])==L"image-probe") {
      const auto image=open_image(argv[2],false); // File attributes only; never reads any bytes from the file.
      return fwrite(image.stamp.data(),1,image.stamp.size(),stdout)==image.stamp.size()?0:6;
    }
    if(argc==4 && std::wstring_view(argv[1])==L"image-read") {
      auto image=open_image(argv[2],true);
      if(image.stamp!=utf8(argv[3]))return 7; // Exact same file + size + timestamps as before consent.
      winrt::init_apartment(winrt::apartment_type::multi_threaded);
      try {
        const auto data=encode_screen_file(image);
        return fwrite(data.data(),1,data.size(),stdout)==data.size()?0:6;
      }catch(const winrt::hresult_error&){return 8;}
    }
    if (argc == 2 && std::wstring_view(argv[1]) == L"list") {
      std::vector<std::unique_ptr<Window>> windows;
      const auto desktop=GetThreadDesktop(GetCurrentThreadId());
      if (!desktop) return 4;
      EnumDesktopWindows(desktop, list_window, reinterpret_cast<LPARAM>(&windows));
      std::string data = "[";
      for (const auto& w : windows) {
        if (data.size() > 1) data += ",";
        describe(*w, data);
      }
      data += "]";
      return fwrite(data.data(), 1, data.size(), stdout) == data.size() ? 0 : 6;
    }
    if (argc != 7) return 2;
    const std::wstring_view mode(argv[1]);
    if (mode != L"probe" && mode != L"capture") return 2;
    auto window = rebind(argv);
    if (!window || !same_window(*window)) return 3;
    if (mode == L"probe") return 0;
    winrt::init_apartment(winrt::apartment_type::multi_threaded);
    const auto data = snapshot(*window);
    return fwrite(data.data(), 1, data.size(), stdout) == data.size() ? 0 : 6;
  } catch (const ImagePathError&) {
    return 7;
  } catch (const ImageContentError&) {
    return 8;
  } catch (...) {
    // No OS exception text, window names, image bytes, or metadata in diagnostics.
    return 4;
  }
}
