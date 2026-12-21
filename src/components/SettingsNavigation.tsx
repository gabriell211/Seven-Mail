import { useEffect,useRef,useState,type ReactNode } from "react";
import type { AppSettings } from "../types";
import { Icon,type IconName } from "../icons";
import { ACCENT_PRESETS,accentHex,normalizeAccent,accentSelectionMode } from "../lib/accent-theme.ts";
import { BrandLogo } from "./BrandLogo";
const CATEGORIES=[
 ["general","Geral","settings","Menu lateral, atalhos de teclado e integração com o sistema.","desktop inicialização exclusão cliente padrão menu teclado"],
 ["appearance","Aparência e acessibilidade","monitor","Personalize as cores, o layout e os recursos de acessibilidade do Seven Mail.","cor tema dpi monitor escala fonte contraste animações leitura compacta"],
 ["accounts","Contas e perfis","people","Gerencie suas contas de e-mail e perfis.","imap smtp pop3 senha adicionar conta"],
 ["mail","E-mail","mail","Personalize a leitura, escrita, organização e envio de mensagens.","quick steps ações rápidas regras anexos envio ausência encaminhamento correção"],
 ["signatures","Assinaturas e modelos","pencil","Gerencie assinaturas, modelos e blocos de conteúdo.","assinatura html modelos"],
 ["calendar","Calendário e horário de trabalho","calendar","Configure idioma, data, hora e expediente.","fuso região idioma semana calendário"],
 ["sync","Sincronização e notificações","refresh","Controle atualização automática, retenção e notificações.","intervalo cache som notificações"],
 ["privacy","Privacidade e segurança","shield","Proteja suas mensagens e seu acesso ao aplicativo.","pin bloqueio remetentes conteúdo remoto links"],
 ["certificates","Certificados e políticas","certificate","Gerencie S/MIME e políticas corporativas.","certificado criptografia assinatura política"],
 ["data","Dados e backup","database","Gerencie armazenamento, importação e exportação.","pst backup cache restaurar"],
 ["cloud","Nuvem Seven","cloud","Gerencie sua integração com a nuvem.","cloud armazenamento"],
 ["extensions","Extensões","puzzle","Gerencie as extensões do aplicativo.","plugins extensões"],
 ["about","Sobre","info","Informações, desenvolvedor, contato e atualizações do aplicativo.","versão atualização licença Gabriel Barcelos Seven Desk sistemas contato"],
] as const satisfies readonly (readonly [string,string,IconName,string,string])[];
export type SettingsCategory=typeof CATEGORIES[number][0];
type Category=SettingsCategory;
const normalize=(v:string)=>v.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
export function SettingsNavigation({sections,initialCategory="appearance"}:{sections:Record<Category,ReactNode>;initialCategory?:Category}){
 const [active,setActive]=useState<Category>(initialCategory);
 const [query,setQuery]=useState("");
 const [visited,setVisited]=useState<Category[]>([initialCategory]);
 const matches=CATEGORIES.filter(item=>normalize(item.slice(1).join(" ")).includes(normalize(query.trim())));
 const selected=matches.find(item=>item[0]===active)??matches[0];
 const current=selected?.[0];
 useEffect(()=>{if(current)setVisited(v=>v.includes(current)?v:[...v,current]);},[current]);
 return <div className="settings-workspace settings-navigation">
  <aside className="settings-sidebar"><h1>Configurações</h1><label className="settings-search"><Icon name="search" size={18}/><input aria-label="Pesquisar configurações" placeholder="Pesquisar configurações" value={query} onChange={e=>setQuery(e.target.value)}/></label>
  <nav aria-label="Categorias de configurações">{matches.map(([id,label,icon])=><button type="button" key={id} className={id===current?"active":""} aria-current={id===current?"page":undefined} onClick={()=>setActive(id)}><Icon name={icon} size={20}/><span>{label}</span></button>)}</nav></aside>
  <section className="settings-content" aria-label={selected?.[1]??"Configurações"} tabIndex={0}>{selected?<><header className="settings-page-heading"><Icon name={selected[2]} size={30}/><div><h2>{selected[1]}</h2><p>{selected[3]}</p></div></header>{CATEGORIES.filter(([id])=>visited.includes(id)||id===current).map(([id])=><section key={id} hidden={id!==current} className="settings-section">{sections[id]}</section>)}</>:<p>Nenhuma configuração encontrada.</p>}</section>
 </div>;
}
function MonitorInfo(){
 const read=()=>{const d=document.documentElement.dataset;return {resolution:d.monitorResolution,scale:d.nativeDpiScale,name:d.monitorName,area:d.monitorWidth&&d.monitorHeight?d.monitorWidth+" × "+d.monitorHeight:undefined};};
 const [info,setInfo]=useState(read);
 useEffect(()=>{const update=()=>setInfo(read());window.addEventListener("seven-mail:display-info",update);update();return()=>window.removeEventListener("seven-mail:display-info",update);},[]);
 const scale=Number(info.scale);
 return <article className="appearance-card display-info"><h3><Icon name="monitor" size={24}/> Informações da tela</h3><p>Resolução e escala detectadas do seu monitor.</p><dl>{[["Resolução",info.resolution],["DPI (escala do sistema)",Number.isFinite(scale)&&scale>0?Math.round(scale*100)+"% ("+Math.round(scale*96)+" DPI)":undefined],["Monitor",info.name],["Área útil (pixels lógicos)",info.area],["Taxa de atualização",undefined]].map(([label,value])=><div key={label}><dt><Icon name={label==="Resolução"||label==="Monitor"?"monitor":label==="Taxa de atualização"?"refresh":"rule"} size={16}/>{label}</dt><dd>{value||"Não disponível"}</dd></div>)}</dl></article>;
}
function ColorPreview(){
 return <article className="appearance-card color-preview"><div className="preview-heading"><h3><Icon name="eye" size={22}/> Pré-visualização</h3><span>Personalização de cor</span></div><p>Veja como a cor de destaque escolhida é aplicada na interface do Seven Mail.</p><div className="mini-mail" aria-hidden="true"><header><BrandLogo variant="rail"/><b>Seven Mail</b><span className="mini-search"><Icon name="search" size={13}/></span><i className="mini-header-action"><Icon name="sun" size={13}/></i><i className="mini-header-action"><Icon name="star" size={13}/></i></header><div className="mini-mail-grid"><aside>{(["mail","calendar","people","check","note","rule","settings"] as const).map(icon=><i key={icon}><Icon name={icon} size={14}/></i>)}</aside><div className="mini-inbox"><div className="mini-inbox-toolbar"><span/><span/><span/></div>{[0,1,2,3].map(i=><div key={i} className={"mini-message"+(i===0?" selected":"")}><i/><span><b/><small/></span>{i===0&&<em/>}</div>)}</div><div className="mini-reading"><div className="mini-reading-heading"><b/><em>Importante</em></div><small/>{[0,1,2,3].map(i=><span key={i}/>)}<div className="mini-reading-actions"><strong><Icon name="reply" size={13}/> Responder</strong><i><Icon name="star" size={16}/></i></div></div></div></div></article>;
}
export function AppearanceSettings({settings,onChange}:{settings:AppSettings;onChange:(s:AppSettings)=>void}){
 const color=normalizeAccent(settings.accentColor);
 const hueRef=useRef<HTMLInputElement>(null);
 const set=<K extends keyof AppSettings>(key:K,value:AppSettings[K])=>onChange({...settings,[key]:value});
 const change=(value:Partial<typeof color>)=>set("accentColor",{...color,...value});
 const custom=accentSelectionMode(settings.accentColor,settings.accentSelectionMode)==="custom";
 const preset=custom?undefined:ACCENT_PRESETS.find(item=>item.hue===color.hue);
 const focusCustomHue=useRef(false);
 useEffect(()=>{
  if(custom&&focusCustomHue.current){focusCustomHue.current=false;hueRef.current?.focus();}
 },[custom]);
 function chooseCustom(){
  if(custom){hueRef.current?.focus();return;}
  focusCustomHue.current=true;
  onChange({...settings,accentColor:color,accentSelectionMode:"custom"});
 }
 function choosePreset(hue:number){
  focusCustomHue.current=false;
  onChange({...settings,accentColor:{...color,hue},accentSelectionMode:"preset"});
 }
 return <div className="appearance-layout"><div className="appearance-column">
 <article className="appearance-card color-customization"><h3>Personalização de cores</h3><p>Defina a cor de destaque do Seven Mail e veja o resultado em tempo real.</p><h4>Cor de destaque</h4>
 <div className="accent-presets">{ACCENT_PRESETS.map(item=><button key={item.hue} type="button" aria-pressed={preset?.hue===item.hue} onClick={()=>choosePreset(item.hue)}><i style={{background:accentHex({hue:item.hue,saturation:85,lightness:55})}}>{preset?.hue===item.hue&&<Icon name="check" size={15}/>}</i>{item.name}</button>)}<button type="button" className="accent-custom" aria-pressed={custom} aria-expanded={custom} onClick={chooseCustom}><Icon name="eyedropper" size={23}/><span>Personalizada</span></button></div>
 <div className={custom?"accent-hue-row":"accent-hue-row preset-color-row"}>{custom&&<label>Ajuste da cor (personalizada)<input ref={hueRef} className="hue-slider" aria-label="Matiz da cor" type="range" min={0} max={360} value={color.hue} onChange={e=>change({hue:Number(e.target.value)})}/></label>}<div><span>Cor selecionada</span><div className="accent-sample"><i style={{background:accentHex(color)}}/><span><b>{preset?.name==="Roxo"?"Roxo Nebulosa":preset?.name||"Personalizada"}</b><small>{accentHex(color).toUpperCase()}</small></span></div></div></div>
 {([["saturation","Intensidade da cor"],["lightness","Brilho do destaque"]] as const).map(([key,label])=><label className="accent-slider" key={key}><span>{label}</span><div><input type="range" min={0} max={100} style={{background:`linear-gradient(to right,var(--custom-accent) ${color[key]}%,var(--muted2) ${color[key]}%)`}} value={color[key]} onChange={e=>change({[key]:Number(e.target.value)})}/><output>{color[key]}%</output></div></label>)}
 </article>
 <div className="appearance-controls">
 <label><span><b>Escala da interface</b><small>Ajusta o tamanho de todos os elementos.</small></span><select value={settings.uiScale??1} onChange={e=>set("uiScale",Number(e.target.value) as AppSettings["uiScale"])}>{[.9,1,1.1,1.2].map(n=><option key={n} value={n}>{Math.round(n*100)}%</option>)}</select></label>
 <label><span><b>Tamanho da fonte</b><small>Define o tamanho padrão do texto.</small></span><select value={settings.fontSize??"medium"} onChange={e=>set("fontSize",e.target.value as AppSettings["fontSize"])}><option value="small">Pequena</option><option value="medium">Média</option><option value="large">Grande</option></select></label>
 <label><span><b>Lista compacta</b><small>Exibe mais mensagens na lista.</small></span><input className="settings-switch" type="checkbox" checked={settings.compact} onChange={e=>set("compact",e.target.checked)}/></label>
 <label><span><b>Pré-visualização da mensagem</b><small>Quantas linhas do conteúdo mostrar na lista.</small></span><select value={settings.previewLines} onChange={e=>set("previewLines",Number(e.target.value) as AppSettings["previewLines"])}><option value={1}>1 linha</option><option value={2}>2 linhas</option></select></label>
 <label><span><b>Posição do painel de leitura</b><small>Define onde o conteúdo será exibido.</small></span><select value={settings.readingPane} onChange={e=>set("readingPane",e.target.value as AppSettings["readingPane"])}><option value="right">À direita</option><option value="bottom">Abaixo</option><option value="off">Desativado</option></select></label>
 <label><span><b>Marcar como lida automaticamente</b><small>Tempo para marcar após abrir.</small></span><select value={settings.markReadDelayMs} onChange={e=>set("markReadDelayMs",Number(e.target.value))}>{[[0,"Imediatamente"],[500,"0,5 s"],[1200,"1,2 s"],[3000,"3 s"]].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
 <label><span><b>Alto contraste</b></span><input className="settings-switch" type="checkbox" checked={Boolean(settings.highContrast)} onChange={e=>set("highContrast",e.target.checked)}/></label>
 <label><span><b>Reduzir animações</b></span><input className="settings-switch" type="checkbox" checked={Boolean(settings.reduceMotion)} onChange={e=>set("reduceMotion",e.target.checked)}/></label>
 </div></div><div className="appearance-column"><ColorPreview/><MonitorInfo/></div></div>;
}
