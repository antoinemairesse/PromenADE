/** Title bar switch between the simple view and the full workbench. */
import { tx } from "@/platform/i18n";
import { IconButton } from "@/ui";
import { useSimpleView } from "./model";

export function SimpleViewButton() {
  const on = useSimpleView((s) => s.on);
  return (
    <IconButton
      icon="layout"
      action="promenade.simpleView.toggle"
      title={on ? tx("Full View") : tx("Simple View")}
      aria-pressed={on}
    />
  );
}
