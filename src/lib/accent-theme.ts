export type AccentColor={hue:number;saturation:number;lightness:number};
export type AccentSelectionMode="preset"|"custom";
export const DEFAULT_ACCENT:AccentColor={hue:260,saturation:70,lightness:60};
export const ACCENT_PRESETS=[{name:"Roxo",hue:260},{name:"Azul",hue:215},{name:"Ciano",hue:185},{name:"Verde",hue:142},{name:"Rosa",hue:330},{name:"Laranja",hue:25}] as const;
const bounded=(v:unknown,max:number,fallback:number)=>typeof v==="number"&&Number.isFinite(v)?Math.min(max,Math.max(0,Math.round(v))):fallback;
export function normalizeAccent(value:unknown):AccentColor{
 const v=value&&typeof value==="object"?value as Partial<AccentColor>:{};
 return {hue:bounded(v.hue,360,260),saturation:bounded(v.saturation,100,70),lightness:bounded(v.lightness,100,60)};
}
/** Keep the explicit custom selection even when its hue equals a preset. */
export function accentSelectionMode(value:unknown,mode:unknown):AccentSelectionMode{
 const color=normalizeAccent(value);
 if(mode==="custom")return "custom";
 return ACCENT_PRESETS.some(item=>item.hue===color.hue)?"preset":"custom";
}
export function accentHex(value:AccentColor):string{
 const {hue,saturation,lightness}=normalizeAccent(value),s=saturation/100,l=lightness/100;
 const a=s*Math.min(l,1-l);
 const f=(n:number)=>{const k=(n+hue/30)%12;return Math.round(255*(l-a*Math.max(-1,Math.min(k-3,9-k,1)))).toString(16).padStart(2,"0");};
 return "#"+f(0)+f(8)+f(4);
}
function luminance(hex:string):number{
 const v=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
 return .2126*v[0]+.7152*v[1]+.0722*v[2];
}
export function accentTokens(value:unknown){
 const c=normalizeAccent(value);
 const color=(lightness:number)=>accentHex({...c,lightness});
 let action=Math.min(c.lightness,48);while(action>0&&(1.05/(luminance(color(action))+.05))<4.5)action--;
 let light=Math.min(c.lightness,48);while(light>0&&(1.05/(luminance(color(light))+.05))<4.5)light--;
 let dark=Math.max(c.lightness,55);while(dark<100&&(luminance(color(dark))+.05)/(luminance("#1a1b25")+.05)<4.5)dark++;
 return {selected:accentHex(c),action:color(action),light:color(light),dark:color(dark)};
}
export function savedAccent():unknown{try{return JSON.parse(localStorage.getItem("seven-mail:settings")||"{}")?.accentColor;}catch{return undefined;}}
export function applyAccent(value:unknown):void{
 const root=document.documentElement;
 const t=accentTokens(value);
 root.style.setProperty("--custom-accent",t.selected);
 root.style.setProperty("--custom-action",t.action);
 root.style.setProperty("--custom-accent-light",t.light);
 root.style.setProperty("--custom-accent-dark",t.dark);
}
