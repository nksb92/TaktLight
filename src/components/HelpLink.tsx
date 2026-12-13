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
        className={`inline-flex items-center gap-1 rounded border border-steel/80 bg-ink text-fog hover:border-ember hover:text-frost transition-colors font-mono text-[10px] ${
          compact ? "px-1.5 py-0.5" : "px-2 py-1"
        } ${className}`}
      >
        <BookOpen className="w-3 h-3 text-ember shrink-0" />
        <span>{label ?? "Docs"}</span>
      </button>
    </HelpTooltip>
  );
}
