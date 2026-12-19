// QA only. Creates and captures one synthetic, non-activating offscreen HWND.
// No other HWND is accepted or enumerated; no monitor capture, files or input.
#define wmain helper_wmain_not_used
#include "../modules-r6/freefall-capture.cpp"
#undef wmain

namespace {
constexpr int W=192,H=128,Tile=32;
struct Place {int x,y;};
bool owned_offscreen(HWND hwnd) {
  DWORD pid=0; RECT r{};
  return hwnd && GetWindowThreadProcessId(hwnd,&pid)==GetCurrentThreadId()
      && pid==GetCurrentProcessId() && GetWindowRect(hwnd,&r)
      && !MonitorFromRect(&r, MONITOR_DEFAULTTONULL);
}
LRESULT CALLBACK paint_qa(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
  if(msg==WM_NCCREATE) {
    auto create=reinterpret_cast<CREATESTRUCTW*>(l);
    SetWindowLongPtrW(hwnd,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(create->lpCreateParams));
  }
  if(msg==WM_WINDOWPOSCHANGING) {
    auto p=reinterpret_cast<Place*>(GetWindowLongPtrW(hwnd,GWLP_USERDATA));
    auto pos=reinterpret_cast<WINDOWPOS*>(l);
    if(p){pos->x=p->x;pos->y=p->y;pos->cx=W;pos->cy=H;pos->flags|=SWP_NOACTIVATE;}
  }
  if(msg==WM_MOUSEACTIVATE)return MA_NOACTIVATE;
  if(msg==WM_ERASEBKGND)return 1;
  if(msg==WM_PAINT) {
    PAINTSTRUCT paint{};
    auto hdc=BeginPaint(hwnd,&paint);
    auto red=CreateSolidBrush(RGB(226,41,53));
    auto green=CreateSolidBrush(RGB(43,198,92));
    for (int y=0;y<H;y+=Tile) for(int x=0;x<W;x+=Tile) {
      RECT tile{x,y,x+Tile,y+Tile};
      FillRect(hdc,&tile,((x+y)/Tile)%2 ? green : red);
    }
    DeleteObject(red);DeleteObject(green);EndPaint(hwnd,&paint);
    return 0;
  }
  return DefWindowProcW(hwnd,msg,w,l);
}
bool decode_checker(const std::vector<uint8_t>& data,UINT w,UINT h) {
  winrt::com_ptr<IWICImagingFactory> factory;
  winrt::check_hresult(CoCreateInstance(CLSID_WICImagingFactory,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(factory.put())));
  winrt::com_ptr<IWICStream> bytes;
  winrt::check_hresult(factory->CreateStream(bytes.put()));
  winrt::check_hresult(bytes->InitializeFromMemory(const_cast<BYTE*>(data.data()),static_cast<DWORD>(data.size())));
  winrt::com_ptr<IWICBitmapDecoder> decoder;
  winrt::check_hresult(factory->CreateDecoderFromStream(bytes.get(),nullptr,WICDecodeMetadataCacheOnLoad,decoder.put()));
  winrt::com_ptr<IWICBitmapFrameDecode> frame;
  winrt::check_hresult(decoder->GetFrame(0,frame.put()));
  UINT dw=0,dh=0;winrt::check_hresult(frame->GetSize(&dw,&dh));
  if(dw!=w||dh!=h||w!=W||h!=H)return false;
  winrt::com_ptr<IWICFormatConverter> convert;
  winrt::check_hresult(factory->CreateFormatConverter(convert.put()));
  winrt::check_hresult(convert->Initialize(frame.get(),GUID_WICPixelFormat24bppBGR,WICBitmapDitherTypeNone,nullptr,0,WICBitmapPaletteTypeCustom));
  for (int y=Tile/2;y<H;y+=Tile) for(int x=Tile/2;x<W;x+=Tile) {
    WICRect r{x,y,1,1};BYTE p[3]{};
    winrt::check_hresult(convert->CopyPixels(&r,3,3,p));
    if(((x+y-Tile)/Tile)%2 ? !(p[1]>160 && p[2]<85) : !(p[2]>175 && p[1]<85))return false;
  }
  return true;
}
int run_qa() {
  if(!is_input_desktop()) {std::puts("WGC skipped: unavailable input desktop");return 77;}
  if(!GraphicsCaptureSession::IsSupported()){std::puts("WGC skipped: OS/session does not support capture");return 77;}
  const int left=GetSystemMetrics(SM_XVIRTUALSCREEN),top=GetSystemMetrics(SM_YVIRTUALSCREEN);
  if(left < -100000 || top < -100000)return 2;
  Place p{left-W-512,top-H-512};
  auto instance=GetModuleHandleW(nullptr);
  WNDCLASSW cls{};cls.hInstance=instance;cls.lpfnWndProc=paint_qa;cls.lpszClassName=L"RelayFreefallOffscreenQATarget";
  if(!RegisterClassW(&cls))return 3;
  const auto hwnd=CreateWindowExW(WS_EX_NOACTIVATE|WS_EX_TOOLWINDOW,cls.lpszClassName,L"Synthetic QA frame",
      WS_POPUP|WS_DISABLED,p.x,p.y,W,H,nullptr,nullptr,instance,&p);
  if(!hwnd){std::printf("WGC skipped: synthetic window creation denied or unavailable (%lu)\n",GetLastError());return 77;}
  const auto destroy=[](HWND window){DestroyWindow(window);};
  const std::unique_ptr<std::remove_pointer_t<HWND>,decltype(destroy)> keep{hwnd,destroy};
  if(!owned_offscreen(hwnd))return 4;
  ShowWindow(hwnd,SW_SHOWNOACTIVATE);
  if(!owned_offscreen(hwnd)||!IsWindowVisible(hwnd))return 5;
  InvalidateRect(hwnd,nullptr,FALSE);UpdateWindow(hwnd);
  const auto interop=get_activation_factory<GraphicsCaptureItem,IGraphicsCaptureItemInterop>();
  GraphicsCaptureItem item{nullptr};
  winrt::check_hresult(interop->CreateForWindow(hwnd,winrt::guid_of<GraphicsCaptureItem>(),winrt::put_abi(item)));
  const auto size=item.Size();
  if(size.Width!=W||size.Height!=H)return 7;
  winrt::com_ptr<ID3D11Device>d3d;winrt::com_ptr<ID3D11DeviceContext>context;
  auto hr=D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,D3D11_CREATE_DEVICE_BGRA_SUPPORT,nullptr,0,D3D11_SDK_VERSION,d3d.put(),nullptr,context.put());
  if(FAILED(hr)){
    d3d=nullptr;context=nullptr;
    winrt::check_hresult(D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_WARP,nullptr,D3D11_CREATE_DEVICE_BGRA_SUPPORT,nullptr,0,D3D11_SDK_VERSION,d3d.put(),nullptr,context.put()));
  }
  winrt::com_ptr<::IInspectable>inspectable;
  winrt::check_hresult(CreateDirect3D11DeviceFromDXGIDevice(d3d.as<IDXGIDevice>().get(),inspectable.put()));
  auto pool=Direct3D11CaptureFramePool::CreateFreeThreaded(inspectable.as<IDirect3DDevice>(),DirectXPixelFormat::B8G8R8A8UIntNormalized,1,size);
  auto session=pool.CreateCaptureSession(item);
  try{session.IsCursorCaptureEnabled(false);}catch(...){}
  auto event=std::shared_ptr<void>(CreateEventW(nullptr,FALSE,FALSE,nullptr),CloseHandleOnce{});
  if(!event)return 8;
  const auto arrival=pool.FrameArrived(winrt::auto_revoke,[event](auto const&,auto const&) noexcept {SetEvent(event.get());});
  if(!owned_offscreen(hwnd)||!is_input_desktop())return 9;
  session.StartCapture();
  InvalidateRect(hwnd,nullptr,FALSE);UpdateWindow(hwnd);
  Direct3D11CaptureFrame frame{nullptr};
  const auto deadline=GetTickCount64()+3400;
  while(!frame&&GetTickCount64()<deadline){
    if(WaitForSingleObject(event.get(),33)==WAIT_OBJECT_0)frame=pool.TryGetNextFrame();
    MSG msg{};
    while(PeekMessageW(&msg,hwnd,0,0,PM_REMOVE)){DispatchMessageW(&msg);}
  }
  if(!frame){std::puts("WGC inconclusive: no frame for the offscreen window");return 77;}
  if(!owned_offscreen(hwnd)||frame.ContentSize().Width!=W||frame.ContentSize().Height!=H)return 10;
  auto access=frame.Surface().as<::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();
  winrt::com_ptr<ID3D11Texture2D> texture,staging;
  winrt::check_hresult(access->GetInterface(IID_PPV_ARGS(texture.put())));
  D3D11_TEXTURE2D_DESC desc{};texture->GetDesc(&desc);
  if(desc.Width!=W||desc.Height!=H||desc.Format!=DXGI_FORMAT_B8G8R8A8_UNORM)return 11;
  desc.Usage=D3D11_USAGE_STAGING;desc.CPUAccessFlags=D3D11_CPU_ACCESS_READ;desc.BindFlags=0;desc.MiscFlags=0;
  winrt::check_hresult(d3d->CreateTexture2D(&desc,nullptr,staging.put()));
  context->CopyResource(staging.get(),texture.get());
  frame.Close();session.Close();pool.Close();
  D3D11_MAPPED_SUBRESOURCE mapped{};
  winrt::check_hresult(context->Map(staging.get(),0,D3D11_MAP_READ,0,&mapped));
  std::vector<uint8_t> data;
  try {data=jpeg(static_cast<const uint8_t*>(mapped.pData),desc.Width,desc.Height,mapped.RowPitch);}
  catch(...){context->Unmap(staging.get(),0);throw;}
  context->Unmap(staging.get(),0);
  if(!decode_checker(data,W,H)){
    std::puts("WGC inconclusive: offscreen frame did not contain the synthetic pattern");return 77;
  }
  std::printf("WGC passed: owned offscreen window only; %dx%d JPEG, %zu bytes, 24 verified tiles\n",W,H,data.size());
  return 0;
}
}
int wmain() {
  try {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    winrt::init_apartment(winrt::apartment_type::multi_threaded);
    return run_qa();
  } catch(const winrt::hresult_error& e) {
    std::printf("WGC inconclusive: Windows API error 0x%08lx\n",static_cast<unsigned long>(e.code().value));
    return 77;
  } catch(...) {
    std::puts("WGC failed: unexpected local fixture error");
    return 1;
  }
}
