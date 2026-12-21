import { CommandMenu } from "./CommandMenu";
import { Icon } from "../icons";
import type { AppSection, ReadingPane } from "../types";
import type { SettingsCategory } from "./SettingsNavigation";

interface DesktopMenuProps {
  section: AppSection;
  canSync: boolean;
  ribbonCollapsed: boolean;
  readingPane: ReadingPane;
  onHome: () => void;
  onAddAccount: () => void;
  onOpenSettings: (category: SettingsCategory) => void;
  onSync: (allAccounts: boolean) => void;
  onToggleRibbon: () => void;
  onReadingPane: (pane: ReadingPane) => void;
}

export function DesktopMenu({section,canSync,ribbonCollapsed,readingPane,onHome,onAddAccount,onOpenSettings,onSync,onToggleRibbon,onReadingPane}: DesktopMenuProps) {
  return <nav className="desktop-menu" aria-label="Menu de comandos">
    <CommandMenu label="Arquivo" className="desktop-menu-dropdown" triggerIcon="chevron" showLabel>
      <button type="button" onClick={onAddAccount}><Icon name="userplus" size={16}/>Adicionar conta</button>
      <button type="button" onClick={()=>onOpenSettings("accounts")}><Icon name="people" size={16}/>Contas e perfis</button>
      <button type="button" onClick={()=>onOpenSettings("data")}><Icon name="database" size={16}/>Dados e backup</button>
      <button type="button" onClick={()=>onOpenSettings("general")}><Icon name="settings" size={16}/>Configurações</button>
    </CommandMenu>
    <button type="button" className="desktop-menu-item" aria-current={section==="mail"?"page":undefined} onClick={onHome}>Página Inicial</button>
    <CommandMenu label="Enviar/Receber" className="desktop-menu-dropdown" triggerIcon="chevron" showLabel>
      <button type="button" disabled={!canSync} onClick={()=>onSync(false)}><Icon name="refresh" size={16}/>Atualizar caixa atual</button>
      <button type="button" disabled={!canSync} onClick={()=>onSync(true)}><Icon name="refresh" size={16}/>Enviar/receber todas as contas</button>
    </CommandMenu>
    <CommandMenu label="Exibir" className="desktop-menu-dropdown" triggerIcon="chevron" showLabel>
      <button type="button" aria-pressed={!ribbonCollapsed} onClick={onToggleRibbon}><Icon name={ribbonCollapsed?"expand":"check"} size={16}/>{ribbonCollapsed?"Mostrar faixa de ferramentas":"Recolher faixa de ferramentas"}</button>
      {(["right","bottom","off"] as const).map((pane)=><button type="button" key={pane} aria-pressed={readingPane===pane} className={readingPane===pane?"active":undefined} onClick={()=>onReadingPane(pane)}><Icon name={readingPane===pane?"check":"monitor"} size={16}/>{pane==="right"?"Leitura à direita":pane==="bottom"?"Leitura abaixo":"Ocultar painel de leitura"}</button>)}
      <button type="button" onClick={()=>onOpenSettings("appearance")}><Icon name="monitor" size={16}/>Aparência e acessibilidade</button>
    </CommandMenu>
    <button type="button" className="desktop-menu-item" onClick={()=>onOpenSettings("about")}>Ajuda</button>
  </nav>;
}
