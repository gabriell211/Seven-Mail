import React from "react";
import ReactDOM from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import App from "./App";
import "./styles.css";
import "./startup-recovery.css";
import { applyTheme, savedTheme } from "./lib/theme";
import { startDesktopLayout } from "./lib/desktop-layout-native";
import { applyAccent, savedAccent } from "./lib/accent-theme";

// Set before React mounts to avoid a light flash during launch or unlock.
applyTheme(savedTheme(),window.matchMedia("(prefers-color-scheme: dark)").matches);

applyAccent(savedAccent());
const stopDesktopLayout=startDesktopLayout();
if(import.meta.hot)import.meta.hot.dispose(stopDesktopLayout);

type StartupStatus = "initializing" | "ready" | "data_root" | "storage_lock" | "storage_initialize" | "queue_recovery" | "attachment_cache" | "unavailable";
const recoveryMessages: Record<Exclude<StartupStatus, "ready" | "initializing">,string> = {
  data_root: "Não foi possível localizar ou acessar a pasta de dados.",
  storage_lock: "O armazenamento está em uso ou não pôde ser bloqueado com segurança.",
  storage_initialize: "Não foi possível validar os dados locais ou a chave original de criptografia.",
  queue_recovery: "Foi encontrada uma operação de envio interrompida que precisa de recuperação.",
  attachment_cache: "O cache de anexos não pôde ser validado ou limpo com segurança.",
  unavailable: "Não foi possível confirmar a inicialização do aplicativo.",
};

function StartupGate(){
  const desktop="__TAURI_INTERNALS__" in window;
  const [status,setStatus]=React.useState<StartupStatus>(desktop?"initializing":"ready");
  React.useEffect(()=>{
    if(!desktop)return;
    let active=true;
    let timer:ReturnType<typeof setTimeout>|undefined;
    async function check(){
      try{
        const result=await invoke<string>("startup_status");
        if(!active)return;
        if(result==="initializing"){
          timer=setTimeout(check,200);
          return;
        }
        if(result==="ready"||Object.prototype.hasOwnProperty.call(recoveryMessages,result)){
          setStatus(result as StartupStatus);
        }else{
          setStatus("unavailable");
        }
      }catch{
        if(active)setStatus("unavailable");
      }
    }
    void check();
    return ()=>{active=false;if(timer!==undefined)clearTimeout(timer);};
  },[desktop]);
  if(status==="ready")return <App/>;
  if(status==="initializing")return <main className="startup-recovery" role="status"><h1>Seven Mail</h1><p>Verificando seus dados locais…</p></main>;
  return <main className="startup-recovery" role="alert">
    <section>
      <h1>Recuperação de inicialização</h1>
      <p>{recoveryMessages[status]}</p>
      <p>O acesso ao e-mail e a sincronização foram bloqueados para proteger seus dados. Feche o aplicativo, corrija o problema e abra novamente.</p>
      <p>Não apague a pasta AppData nem redefina credenciais. Consulte o log de inicialização em Seven Mail/Diagnostics/startup.log.</p>
      <small>Diagnóstico: {status}</small>
    </section>
  </main>;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <StartupGate />
  </React.StrictMode>
);
