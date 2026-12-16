/** The status bar's reminder that debug mode records: memory, freezes and slow calls; opens the debug page. */
import { tx } from "@/platform/i18n";
import { BarButton } from "@/ui";
import { openDebugPage } from "./page";
import { useDebug } from "./recorder";

export function DebugStatus() {
  const on = useDebug((s) => s.on);
  const memory = useDebug((s) => s.memory[s.memory.length - 1]?.total ?? null);
  const freezes = useDebug((s) => s.freezes.length);
  const slow = useDebug((s) => s.slow.length);
  if (!on) return null;
  const shown = memory === null ? "…" : `${Math.round(memory / 1048576)} MB`;
  return (
    <BarButton
      variant="status"
      emphasis={freezes > 0}
      tooltip={tx("Debug mode records what slows the IDE down. Click for the details and the report.")}
      onClick={() => void openDebugPage()}
    >
      {tx`Debug · ${shown} · ${freezes} freezes · ${slow} slow`}
    </BarButton>
  );
}
