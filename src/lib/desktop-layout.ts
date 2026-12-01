export type Size = { width:number; height:number };
export type NativeDisplay = { client:Size; scaleFactor:number; workArea?:Size };
export type DesktopLayout = { width:number; height:number; mode:"wide"|"compact"|"narrow"; short:boolean };
function valid(value:number):boolean { return Number.isFinite(value)&&value>0; }
export function logicalSize(size:Size, scaleFactor:number):Size|undefined {
  if(!valid(scaleFactor)||!valid(size.width)||!valid(size.height))return undefined;
  return {width:size.width/scaleFactor,height:size.height/scaleFactor};
}
/** OS pixels are converted once; the user's UI zoom is a separate factor.
 * Browser viewport is also a cap for webview zoom and transient native events. */
export function desktopLayout(viewport:Size, uiScale:number, native?:NativeDisplay):DesktopLayout {
  const scale=valid(uiScale)?uiScale:1;
  const client=native?logicalSize(native.client,native.scaleFactor):undefined;
  const width=Math.max(1,Math.floor(Math.min(valid(viewport.width)?viewport.width:client?.width??1440,client?.width??Infinity)/scale));
  const height=Math.max(1,Math.floor(Math.min(valid(viewport.height)?viewport.height:client?.height??900,client?.height??Infinity)/scale));
  return {width,height,mode:width<900?"narrow":width<1200?"compact":"wide",short:height<650};
}
