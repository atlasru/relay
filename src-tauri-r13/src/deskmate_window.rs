//! Native DeskMate bounds. All HWND mutations happen on the Tauri UI thread.
use serde_json::{json,Value};
use tauri::{AppHandle,WebviewWindow};
use windows_sys::Win32::{
    Foundation::{HWND,RECT},
    Graphics::{
        Dwm::{DwmExtendFrameIntoClientArea,DwmSetWindowAttribute,DWMSBT_NONE,DWMNCRP_DISABLED,DWMWA_NCRENDERING_POLICY,DWMWA_SYSTEMBACKDROP_TYPE},
        Gdi::{CombineRgn,CreateRectRgn,CreateRoundRectRgn,DeleteObject,PtInRegion,SetWindowRgn,GetWindowRgn,RGN_OR},
    },
    UI::{Controls::MARGINS,WindowsAndMessaging::{GetWindowLongPtrW,GetWindowRect,IsWindowVisible,SetWindowLongPtrW,SetWindowPos,GWL_STYLE,SWP_FRAMECHANGED,SWP_NOACTIVATE,SWP_NOZORDER,WS_CAPTION,WS_THICKFRAME,WS_SYSMENU,WS_MINIMIZEBOX,WS_MAXIMIZEBOX}},
};

pub(super) const WIDTH:f64=342.;
pub(super) const HEIGHT:f64=112.;
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(super) enum Surface{Quick,Ask,Visual}
impl Surface{
    pub(super) fn name(self)->&'static str{match self{Self::Quick=>"quick",Self::Ask=>"ask",Self::Visual=>"visual"}}
}
#[derive(Clone,Copy,Debug,PartialEq)]
pub(super) struct Layout{pub(super) surface:Surface,width:f64,height:f64}
impl Layout {
    pub(super) const QUICK:Self=Self{surface:Surface::Quick,width:WIDTH,height:HEIGHT};
    pub(super) fn request(stage:&str,height:Option<f64>)->Option<Self>{
        if height.is_some_and(|n|!n.is_finite()){return None}
        Some(match stage {
            "quick"=>Self::QUICK,
            "ask"=>Self{surface:Surface::Ask,width:WIDTH,height:height.unwrap_or(218.).clamp(112.,332.).round()},
            "visual"=>Self{surface:Surface::Visual,width:574.,height:595.},
            _=>return None,
        })
    }
}
#[derive(Clone,Copy,Debug,PartialEq,Eq)]
struct Bounds{x:i32,y:i32,w:i32,h:i32}
#[derive(Clone,Copy,Debug,PartialEq)]
struct Position{bounds:Bounds,work:Bounds,scale:f64,surface:Surface}
#[derive(Clone,Copy,Debug)]
pub(super) struct Applied{position:Position}
impl Applied {
    pub(super) fn material(self)->&'static str {
        "panel-glass"
    }
}

fn normalize_scale(scale:f64)->f64 {
    if scale.is_finite(){scale.clamp(0.5,5.)}else{1.}
}
fn px(value:f64,scale:f64)->i32{(value*scale).round() as i32}
fn bounds(work:Bounds,scale:f64,layout:Layout)->Position{
    let scale=normalize_scale(scale);
    let gutter=px(10.,scale);
    let max_w=work.w.saturating_sub(gutter).max(1);
    let max_h=work.h.saturating_sub(gutter).max(1);
    let w=px(layout.width,scale).clamp(1,max_w);
    let h=px(layout.height,scale).clamp(1,max_h);
    let free_w=work.w.saturating_sub(w).max(0);
    let free_h=work.h.saturating_sub(h).max(0);
    // Upstream DeskMate placed the pet around work-area right−110,
    // bottom−100 logical pixels. The pet sits near our quick surface's right
    // edge and above its composer. Compact windows use that same neighborhood.
    let right=px(72.,scale).min(free_w/2);
    let bottom=px(16.,scale).min(free_h/2);
    Position{bounds:Bounds{x:work.x.saturating_add(free_w-right),y:work.y.saturating_add(free_h-bottom),w,h},
             work,scale,surface:layout.surface}
}
fn monitor(app:&AppHandle,window:&WebviewWindow,from_cursor:bool)->Option<tauri::Monitor>{
    let pointed=if from_cursor{app.cursor_position().ok().and_then(|p|
        app.monitor_from_point(p.x,p.y).ok().flatten())}else{None};
    pointed.or_else(||window.current_monitor().ok().flatten()).or_else(||app.primary_monitor().ok().flatten())
}
fn hwnd(window:&WebviewWindow)->Result<HWND,String>{
    window.hwnd().map(|h|h.0 as HWND).map_err(|_|"Не удалось открыть окно DeskMate.".to_owned())
}
fn rect(hwnd:HWND)->Option<Bounds>{
    let mut rect=RECT::default();
    // SAFETY: HWND belongs to our live companion. RECT is valid for the call.
    if unsafe{GetWindowRect(hwnd,&mut rect)}==0{return None}
    Some(Bounds{x:rect.left,y:rect.top,w:rect.right.saturating_sub(rect.left),h:rect.bottom.saturating_sub(rect.top)})
}
fn apply_region(hwnd:HWND,pos:Position)->bool{
    let Bounds{w,h,..}=pos.bounds;
    let scale=pos.scale;
    // The quick surface consists of two small shapes. Its empty upper left
    // area is absent from the OS window region, rather than merely transparent.
    // SAFETY: every created GDI region is deleted exactly once, or ownership
    // is transferred to Windows by a successful SetWindowRgn.
    unsafe{
        let region=if pos.surface==Surface::Quick&&w>=px(180.,scale)&&h>=px(90.,scale){
            let main=CreateRoundRectRgn(0,px(49.,scale),w,h,px(26.,scale),px(26.,scale));
            if main.is_null(){return false}
            let pet=CreateRoundRectRgn(w-px(64.,scale),0,w,px(65.,scale).min(h),px(38.,scale),px(38.,scale));
            if pet.is_null(){DeleteObject(main);return false}
            let result=CombineRgn(main,main,pet,RGN_OR);
            DeleteObject(pet);
            if result==0{DeleteObject(main);return false}
            main
        }else{
            let radius=px(22.,scale).min(w).min(h).max(1);
            CreateRoundRectRgn(0,0,w,h,radius,radius)
        };
        if region.is_null(){return false}
        if SetWindowRgn(hwnd,region,1)==0{DeleteObject(region);return false}
        true
    }
}
const NATIVE_CHROME:u32=WS_CAPTION|WS_THICKFRAME|WS_SYSMENU|WS_MINIMIZEBOX|WS_MAXIMIZEBOX;
fn popup_chrome(hwnd:HWND, first:bool)->bool{
    // Desktop Acrylic coats the entire HWND; a transparent WebView cannot
    // erase that gray backing between the cards. Leave the host transparent
    // and draw the glass finish only on the cards.
    unsafe{
        let style=GetWindowLongPtrW(hwnd,GWL_STYLE);
        let changed=(style as u32 & NATIVE_CHROME)!=0;
        if changed{SetWindowLongPtrW(hwnd,GWL_STYLE,style & !(NATIVE_CHROME as isize));}
        if first||changed{
            let none=DWMSBT_NONE;
            let disable=DWMNCRP_DISABLED;
            let zero=MARGINS{cxLeftWidth:0,cxRightWidth:0,cyTopHeight:0,cyBottomHeight:0};
            let _=DwmSetWindowAttribute(hwnd,DWMWA_SYSTEMBACKDROP_TYPE as u32,(&none as *const i32).cast(),4);
            let _=DwmSetWindowAttribute(hwnd,DWMWA_NCRENDERING_POLICY as u32,(&disable as *const i32).cast(),4);
            let _=DwmExtendFrameIntoClientArea(hwnd,&zero);
        }
        changed
    }
}
pub(super) fn place(app:&AppHandle,window:&WebviewWindow,layout:Layout,from_cursor:bool,last:Option<Applied>)->Result<Applied,String>{
    let id=hwnd(window)?;
    let screen=monitor(app,window,from_cursor).ok_or("Не удалось найти рабочую область DeskMate.")?;
    let work=screen.work_area();
    let candidate=bounds(Bounds{x:work.position.x,y:work.position.y,w:work.size.width.min(i32::MAX as u32) as i32,
        h:work.size.height.min(i32::MAX as u32) as i32},screen.scale_factor(),layout);
    let changed=popup_chrome(id,last.is_none());
    if let Some(last)=last.filter(|old| !changed&&old.position==candidate&&rect(id)==Some(candidate.bounds)){return Ok(last)}
    let b=candidate.bounds;
    // Avoid a split resize+move across DPI boundaries or raising a focused
    // window during a response. Only this app's own window is targeted.
    if unsafe{SetWindowPos(id,std::ptr::null_mut(),b.x,b.y,b.w,b.h,SWP_NOZORDER|SWP_NOACTIVATE|if changed{SWP_FRAMECHANGED}else{0})}==0{
        return Err("Не удалось выставить размер окна DeskMate.".into());
    }
    if !apply_region(id,candidate){return Err("Не удалось ограничить область окна DeskMate.".into())}
    Ok(Applied{position:candidate})
}
pub(super) fn measure(window:&WebviewWindow,applied:Applied)->Result<Value,String>{
    let id=hwnd(window)?;
    let b=rect(id).ok_or("Не удалось измерить окно DeskMate.")?;
    let Position{work,scale,surface,..}=applied.position;
    let inside=b.x>=work.x&&b.y>=work.y
        &&i64::from(b.x)+i64::from(b.w)<=i64::from(work.x)+i64::from(work.w)
        &&i64::from(b.y)+i64::from(b.h)<=i64::from(work.y)+i64::from(work.h);
    let (clipped,clear_upper_left)=unsafe{
        let region=CreateRectRgn(0,0,1,1);
        if region.is_null(){(false,false)}else{
            let exists=GetWindowRgn(id,region)!=0;
            let cleared=exists&&PtInRegion(region,px(12.,scale),px(12.,scale))==0
                &&PtInRegion(region,b.w/2,b.h-px(20.,scale).max(1))!=0
                &&PtInRegion(region,b.w-px(26.,scale).max(1),px(24.,scale))!=0;
            DeleteObject(region);
            (exists,cleared)
        }
    };
    let inner=window.inner_size().map_err(|_|"Не удалось измерить область DeskMate.")?;
    Ok(json!({"surface":surface.name(),"logicalWidth":f64::from(inner.width)/scale,
        "logicalHeight":f64::from(inner.height)/scale,"physicalWidth":b.w,"physicalHeight":b.h,
        "decorated":window.is_decorated().unwrap_or(true),"visible":unsafe{IsWindowVisible(id)}!=0,
        "clipped":clipped,"clearUpperLeft":clear_upper_left,"acrylicAccepted":false,
        "acrylicRequested":false,"nativeChrome":unsafe{GetWindowLongPtrW(id,GWL_STYLE)} as u32 & NATIVE_CHROME != 0,"material":applied.material(),
        "withinWorkArea":inside,"rightMarginDip":f64::from(work.x.saturating_add(work.w).saturating_sub(b.x.saturating_add(b.w)))/scale,
        "bottomMarginDip":f64::from(work.y.saturating_add(work.h).saturating_sub(b.y.saturating_add(b.h)))/scale}))
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn compact_and_grown_are_stable_at_125_percent(){
        let screen=Bounds{x:-1536,y:-80,w:1536,h:980};
        let quick=bounds(screen,1.25,Layout::QUICK).bounds;
        assert_eq!((quick.w,quick.h),(428,140));
        let text=bounds(screen,1.25,Layout::request("ask",Some(271.)).unwrap()).bounds;
        let vis=bounds(screen,1.25,Layout::request("visual",None).unwrap()).bounds;
        assert_eq!(text.w,quick.w);
        for r in [text,vis] {assert_eq!((r.x+r.w,r.y+r.h),(quick.x+quick.w,quick.y+quick.h));}
    }
    #[test]
    fn stale_or_invalid_web_heights_are_bounded(){
        assert_eq!(Layout::request("ask",Some(-999.)).unwrap().height,112.);
        assert_eq!(Layout::request("ask",Some(98_765.)).unwrap().height,332.);
        assert_eq!(Layout::request("quick",Some(999.)).unwrap(),Layout::QUICK);
        assert!(Layout::request("ask",Some(f64::NAN)).is_none());
        assert!(Layout::request("fullscreen",None).is_none());
    }
    #[test]
    fn even_small_monitors_keep_visual_inside(){
        for scale in [0.75,1.,1.25,1.5,2.,3.] {
            let work=Bounds{x:-281,y:300,w:280,h:238};
            let a=bounds(work,scale,Layout::request("visual",None).unwrap()).bounds;
            assert!(a.x>=work.x&&a.y>=work.y&&a.x+a.w<=work.x+work.w&&a.y+a.h<=work.y+work.h);
        }
    }
}

