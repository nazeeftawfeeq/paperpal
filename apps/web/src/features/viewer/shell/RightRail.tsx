/**
 * The right icon rail (specs/viewer.md §3), the mirror of the left rail: one button per panel
 * (shell/panels.tsx). A click opens that panel, or closes it when it is the one open. Hidden in
 * focus mode, like the left rail, and on phones, where the panels are a bottom sheet with tabs.
 */
import { Button } from "../../../components/ui/button";
import { Tip } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/utils";
import { shortcutText } from "../commands/keys";
import { useViewer } from "../store";
import { PANELS } from "./panels";
import { useIsPhone } from "./RightPanel";

export function RightRail() {
  const { panelOpen, tab, openPanel, setPanelOpen, focusMode } = useViewer();
  const phone = useIsPhone();
  if (phone || focusMode) return null;

  return (
    <nav aria-label="Side panels" className="pp-ui tw:flex tw:h-full tw:w-11 tw:shrink-0 tw:flex-col tw:items-center tw:gap-1 tw:border-l tw:border-border tw:bg-background tw:py-2">
      {PANELS.map(({ id, label, icon: Icon, keys }) => {
        const active = panelOpen && tab === id;
        return (
          <Tip key={id} label={keys ? `${label} (${shortcutText(keys)})` : label} side="left">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={label}
              aria-pressed={active}
              className={cn(active && "tw:bg-accent tw:text-primary")}
              onClick={() => (active ? setPanelOpen(false) : openPanel(id))}
            >
              <Icon />
            </Button>
          </Tip>
        );
      })}
    </nav>
  );
}
