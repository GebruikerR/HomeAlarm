import { filterEvents, formatSince } from "../format";
import {
  dwellUntil,
  levelText,
  roomName,
} from "../lib/helpers";
import type { ConfigPayload, TimelineEvent } from "../types";
import type { FiltersState } from "./Filters";
import { Badge } from "./ui/badge";
import { ScrollArea } from "./ui/scroll-area";
import { Separator } from "./ui/separator";

interface Props {
  events: TimelineEvent[];
  filters: FiltersState;
  config: ConfigPayload["config"];
  now: Date;
}

function EventRow({
  event,
  events,
  config,
  now,
}: {
  event: TimelineEvent;
  events: TimelineEvent[];
  config: ConfigPayload["config"];
  now: Date;
}) {
  const name = roomName(config, event.room);
  return (
    <div className="flex items-baseline gap-2 py-1.5">
      <span className="w-20 shrink-0 text-xs tabular-nums text-muted-foreground">
        {formatSince(event.ts, now)}
      </span>
      {event.kind === "alarm" ? (
        <>
          <span className="text-sm">
            {name} — {event.rule} ({event.level})
          </span>
          <Badge variant="outline" className={levelText(event.level || "")}>
            {event.level}
          </Badge>
          {event.paused && <span className="text-xs text-level-attention">paused</span>}
          {event.cleared_ts && (
            <span className="text-xs text-muted-foreground">
              cleared {formatSince(event.cleared_ts, now)}
            </span>
          )}
        </>
      ) : event.kind === "enter" ? (
        <span className="text-sm">
          Entered {name}
          {dwellUntil(events, event) ? ` · stayed ${dwellUntil(events, event)}` : ""}
        </span>
      ) : (
        <span className="text-sm">Left {name}</span>
      )}
      {event.zone && <span className="text-xs text-muted-foreground">{event.zone}</span>}
    </div>
  );
}

export function Timeline({ events, filters, config, now }: Props) {
  const visible = filterEvents(events, filters).slice().reverse();
  const alarms = events.filter((e) => e.kind === "alarm").slice().reverse();

  return (
    <div>
      <div className="mb-2 text-sm font-semibold">Activity today</div>
      <ScrollArea className="h-96 pr-2">
        {!visible.length && (
          <div className="py-1 text-sm text-muted-foreground">
            No activity for these filters.
          </div>
        )}
        {visible.map((event, i) => (
          <div key={i}>
            <EventRow event={event} events={events} config={config} now={now} />
            {i < visible.length - 1 && <Separator />}
          </div>
        ))}
      </ScrollArea>
      {!!alarms.length && (
        <div className="mt-3">
          <h3 className="mb-1 text-sm font-semibold">Alarm history</h3>
          {alarms.map((alarm, i) => (
            <div key={i}>
              <EventRow event={alarm} events={events} config={config} now={now} />
              {i < alarms.length - 1 && <Separator />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}