import { isTauri } from "@tauri-apps/api/core";
import { currentMonitor, getCurrentWindow } from "@tauri-apps/api/window";
import { desktopLayout, type NativeDisplay } from "./desktop-layout.ts";

/** One listener set per webview, not per React render. */
export function startDesktopLayout():()=>void {
  const root=document.documentElement;
  let disposed=false;
  let generation=0;
  let timer:number|undefined;
  let native:NativeDisplay|undefined;
  const unlisten:Array<()=>void>=[];
  function render(){
    if(disposed)return;
    const scale=Number.parseFloat(getComputedStyle(root).getPropertyValue("--ui-scale"));
    const layout=desktopLayout({width:window.innerWidth,height:window.innerHeight},scale,native);
    root.dataset.desktopLayout=layout.mode;
    root.dataset.desktopShort=String(layout.short);
  }
  async function refresh(){
    const ticket=++generation;
    try{
      const appWindow=getCurrentWindow();
      const [client,scaleFactor,monitor]=await Promise.all([
        appWindow.innerSize(),appWindow.scaleFactor(),currentMonitor().catch(()=>null),
      ]);
      if(disposed||ticket!==generation)return;
      native={client,scaleFactor,workArea:monitor?.workArea.size};
      root.dataset.nativeDpiScale=String(scaleFactor);
      if(monitor){
        root.dataset.monitorWidth=String(Math.round(monitor.workArea.size.width/monitor.scaleFactor));
        root.dataset.monitorHeight=String(Math.round(monitor.workArea.size.height/monitor.scaleFactor));
      }else{
        delete root.dataset.monitorWidth;
        delete root.dataset.monitorHeight;
      }
      render();
    }catch{
      if(disposed||ticket!==generation)return;
      native=undefined;
      render();
    }
  }
  const desktop=isTauri();
  function schedule(){
    // Browser resize is immediate; native IPC is coalesced during dragging.
    native=undefined;
    ++generation;
    render();
    if(!desktop||disposed)return;
    if(timer!==undefined)window.clearTimeout(timer);
    timer=window.setTimeout(()=>{timer=undefined;void refresh();},100);
  }
  window.addEventListener("resize",schedule);
  window.addEventListener("seven-mail:ui-scale-changed",render);
  render();
  if(desktop){
    const appWindow=getCurrentWindow();
    const register=(promise:Promise<()=>void>)=>{void promise.then(stop=>{if(disposed)stop();else unlisten.push(stop);}).catch(()=>undefined);};
    register(appWindow.onResized(schedule));
    register(appWindow.onScaleChanged(schedule));
    register(appWindow.onMoved(schedule));
    void refresh();
  }
  return ()=>{
    disposed=true;
    ++generation;
    if(timer!==undefined)window.clearTimeout(timer);
    window.removeEventListener("resize",schedule);
    window.removeEventListener("seven-mail:ui-scale-changed",render);
    for(const stop of unlisten)stop();
  };
}
