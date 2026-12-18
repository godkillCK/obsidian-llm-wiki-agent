// The layout viewport can stay tall when the iOS keyboard opens. Keep the
// editor attached to the actually visible viewport, including its offset.
type ViewportRect = {width:number;height:number;offsetLeft:number;offsetTop:number};
export interface ViewportSource extends EventTarget {
  innerWidth:number;
  innerHeight:number;
  visualViewport?: (ViewportRect & EventTarget) | null;
}

export function visibleViewport(source: Pick<ViewportSource,"innerWidth"|"innerHeight"|"visualViewport">):ViewportRect {
  const v=source.visualViewport;
  if(v&&Number.isFinite(v.width)&&v.width>0&&Number.isFinite(v.height)&&v.height>0){
    return {width:v.width,height:v.height,offsetLeft:Number.isFinite(v.offsetLeft)?v.offsetLeft:0,offsetTop:Number.isFinite(v.offsetTop)?v.offsetTop:0};
  }
  return {width:source.innerWidth,height:source.innerHeight,offsetLeft:0,offsetTop:0};
}

export function bindVisibleViewport(element:HTMLElement,source:ViewportSource):()=>void {
  const update=()=>{
    const {width,height,offsetLeft,offsetTop}=visibleViewport(source);
    element.style.setProperty("--lwa-vv-width",width+"px");
    element.style.setProperty("--lwa-vv-height",height+"px");
    element.style.setProperty("--lwa-vv-left",offsetLeft+"px");
    element.style.setProperty("--lwa-vv-top",offsetTop+"px");
  };
  const v=source.visualViewport;
  update();
  v?.addEventListener("resize",update);
  v?.addEventListener("scroll",update);
  source.addEventListener("resize",update);
  source.addEventListener("orientationchange",update);
  return ()=>{
    v?.removeEventListener("resize",update);
    v?.removeEventListener("scroll",update);
    source.removeEventListener("resize",update);
    source.removeEventListener("orientationchange",update);
    for(const key of ["width","height","left","top"])element.style.removeProperty("--lwa-vv-"+key);
  };
}
