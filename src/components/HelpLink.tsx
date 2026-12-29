import { BookOpen } from "lucide-react";
import {
  HELP_TOPICS,
  type HelpTopicId,
  openHelpTopic,
} from "../lib/helpLinks";
import { HelpTooltip } from "./HelpTooltip";

interface HelpLinkProps {
  topic: HelpTopicId;
  label?: string;
  compact?: boolean;
  className?: string;
  testId?: string;
}

export function HelpLink({
  topic,
  label,
  compact = true,
  className = "",
  testId,
}: HelpLinkProps) {
  const def = HELP_TOPICS[topic];
  const tooltipText = `${def.title}: ${def.summary} (Opens docs)`;

  return (
    <HelpTooltip text={tooltipText}>
      <button
        type="button"
        data-testid={testId ?? `help-link-${topic}`}
        aria-label={`Open help: ${def.title}`}
        onClick={() => void openHelpTopic(topic)}
        className={`inline-flex items-center justify-center gap-1 rounded border border-steel/80 bg-ink text-fog hover:border-ember hover:text-frost transition-colors font-mono ${
          compact ? "h-7 px-2 text-[10px]" : "h-8 px-2.5 text-xs"
        } ${className}`}
      >
        <BookOpen className="w-3 h-3 text-ember shrink-0" />
        <span>{label ?? "Docs"}</span>
      </button>
    </HelpTooltip>
  );
}
