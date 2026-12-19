// Test-only: no SwitchDesktop, no frame from the user's live desktop.
#define wmain helper_wmain_not_used
#include "../modules-r6/freefall-capture.cpp"
#undef wmain
#include <regex>
#include <thread>

namespace {
struct Result {DWORD exitCode=~0u;std::string info;};
Result local_child(const std::wstring& helper, const std::wstring& args, const std::wstring& desktop) {
  SECURITY_ATTRIBUTES inherit{sizeof(SECURITY_ATTRIBUTES),nullptr,TRUE};
  HANDLE read=nullptr, write=nullptr;
  if (!CreatePipe(&read,&write,&inherit,16384)) return {};
  Handle output{read}, childOutput{write};
  SetHandleInformation(output.get(),HANDLE_FLAG_INHERIT,0);
  Handle nil{CreateFileW(L"NUL",GENERIC_READ | GENERIC_WRITE,FILE_SHARE_READ | FILE_SHARE_WRITE,&inherit,
      OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr)};
  if (nil.get()==INVALID_HANDLE_VALUE) {nil.release();return {};}
  STARTUPINFOW start{};
  start.cb=sizeof(start);
  start.dwFlags=STARTF_USESTDHANDLES;
  start.lpDesktop=const_cast<wchar_t*>(desktop.c_str());
  start.hStdInput=nil.get();start.hStdOutput=childOutput.get();start.hStdError=nil.get();
  PROCESS_INFORMATION process{};
  auto cmd=L"\""+helper+L"\" "+args;
  if (!CreateProcessW(helper.c_str(),cmd.data(),nullptr,nullptr,TRUE,CREATE_NO_WINDOW,nullptr,nullptr,&start,&process)) return {};
  Handle ownedProcess{process.hProcess}, ownedThread{process.hThread};
  childOutput.reset();
  Result out;
  // The maximum expected output is two very small JSON objects. Don't expose unexpected text.
  if(WaitForSingleObject(ownedProcess.get(),3500)!=WAIT_OBJECT_0){
    TerminateProcess(ownedProcess.get(),99);
    WaitForSingleObject(ownedProcess.get(),1000);
    return {};
  }
  GetExitCodeProcess(ownedProcess.get(),&out.exitCode);
  char chunk[1024];
  DWORD got=0;
  while (ReadFile(output.get(),chunk,sizeof(chunk),&got,nullptr) && got>0 && out.info.size()<15000) out.info.append(chunk,got);
  return out;
}
LRESULT CALLBACK WindowProc(HWND hwnd,UINT m,WPARAM w,LPARAM l) {
  if (m==WM_PAINT) {
    PAINTSTRUCT paint{};
    auto hdc=BeginPaint(hwnd,&paint);
    FillRect(hdc,&paint.rcPaint,GetSysColorBrush(COLOR_WINDOW));
    TextOutW(hdc,7,9,L"Synthetic QA target only",24);
    EndPaint(hwnd,&paint);
    return 0;
  }
  return DefWindowProcW(hwnd,m,w,l);
}
int private_desktop(const std::wstring& helper) {
  const auto name=L"RelayFreefallQA-"+std::to_wstring(GetCurrentProcessId())+L"-"+std::to_wstring(GetTickCount64());
  const auto workspace=CreateDesktopW(name.c_str(),nullptr,nullptr,0,
      DESKTOP_CREATEWINDOW|DESKTOP_READOBJECTS|DESKTOP_WRITEOBJECTS|DESKTOP_ENUMERATE,nullptr);
  if (!workspace) return GetLastError()==ERROR_ACCESS_DENIED?77:11;
  const auto old=GetThreadDesktop(GetCurrentThreadId());
  if (!SetThreadDesktop(workspace)) {CloseDesktop(workspace);return GetLastError()==ERROR_ACCESS_DENIED?77:12;}
  int result=13;
  // Never create a window unless we're conclusively on the isolated private desktop.
  wchar_t desktop[96]={}, station[96]={};
  if (GetUserObjectInformationW(GetThreadDesktop(GetCurrentThreadId()),UOI_NAME,desktop,sizeof(desktop),nullptr)
      && name==desktop && GetUserObjectInformationW(GetProcessWindowStation(),UOI_NAME,station,sizeof(station),nullptr)) {
    const auto instance=GetModuleHandleW(nullptr);
    WNDCLASSW cls{};
    cls.hInstance=instance;cls.lpfnWndProc=WindowProc;cls.lpszClassName=L"RelayFreefallQATarget";
    if(RegisterClassW(&cls)) {
      HWND first=CreateWindowExW(0,cls.lpszClassName,L"Private QA Alpha",WS_OVERLAPPEDWINDOW|WS_VISIBLE,100,100,420,290,nullptr,nullptr,instance,nullptr);
      HWND second=CreateWindowExW(0,cls.lpszClassName,L"Private QA Beta",WS_OVERLAPPEDWINDOW|WS_VISIBLE,140,130,480,320,nullptr,nullptr,instance,nullptr);
      if (first && second) {
        const auto location=std::wstring(station)+L"\\"+name;
        const auto listed=local_child(helper,L"list",location);
        const std::regex alpha(R"rx(\{"handle":"([0-9a-f]+)","creation":"([0-9]+)","tag":"([0-9a-f]+)","pid":([0-9]+),"thread":([0-9]+),"process":"freefall-native-fixture.exe","title":"Private QA Alpha"\})rx");
        std::smatch m;
        if(listed.exitCode==0 && std::regex_search(listed.info,m,alpha)
            && listed.info.find("Private QA Beta")!=std::string::npos
            && m[1].str()==hex(reinterpret_cast<uintptr_t>(first))
            && m[4].str()==std::to_string(GetCurrentProcessId())) {
          const auto wide=[](std::string s){return std::wstring(s.begin(),s.end());};
          const auto selection=L" "+wide(m[1].str())+L" "+wide(m[4].str())+L" "+wide(m[5].str())+L" "+wide(m[2].str())+L" "+wide(m[3].str());
          const auto checked=local_child(helper,L"probe"+selection,location);
          // Windows private/hidden desktops are not captured even when HWND matches.
          const auto denied=local_child(helper,L"capture"+selection,location);
          result=(checked.exitCode==3 && denied.exitCode==3 && denied.info.empty())?0:15;
        } else result=14;
      }
      if(first)DestroyWindow(first);if(second)DestroyWindow(second);
      UnregisterClassW(cls.lpszClassName,instance);
    }
  }
  SetThreadDesktop(old);
  CloseDesktop(workspace);
  return result;
}
}

int wmain(int argc,wchar_t**argv) {
  if(argc!=2)return 2;
  try {
    winrt::init_apartment(winrt::apartment_type::multi_threaded);
    // Standalone production codec path with synthetic computed BGRA pixels in memory.
    const UINT w=1880,h=784;
    std::vector<uint8_t> pixels(static_cast<size_t>(w)*h*4);
    for(UINT y=0;y<h;++y)for(UINT x=0;x<w;++x){
      const size_t i=(static_cast<size_t>(y)*w+x)*4;
      pixels[i]=static_cast<uint8_t>(x); pixels[i+1]=static_cast<uint8_t>(y);
      pixels[i+2]=static_cast<uint8_t>(x/10+y/10);pixels[i+3]=255;
    }
    const auto data=jpeg(pixels.data(),w,h,w*4);
    if(data.size()<200||data[0]!=255||data[1]!=216||data[data.size()-2]!=255||data.back()!=217)return 9;
    std::printf("codec=passed jpegBytes=%zu maxDimension=1600 syntheticPixels=true\n",data.size());
    int outcome=0;
    std::thread worker([&]{outcome=private_desktop(argv[1]);});
    worker.join();
    if(outcome==77){std::puts("privateDesktop=skipped: Windows denied creating private QA desktop");return 0;}
    if(outcome) {std::printf("privateDesktop=failed code=%d\n",outcome);return outcome;}
    std::puts("privateDesktop=passed syntheticWindows=2 inactiveCaptureRejected=true");
    return 0;
  }catch(...){return 4;}
}
