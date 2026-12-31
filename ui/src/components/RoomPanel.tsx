import { formatDuration, formatSince } from "../format";
import { parseWhen } from "../rules";
import {
  roomName,
  roomRules,
  roomSegments,
} from "../lib/helpers";
import type { ConfigPayload, StatePayload, TimelineEvent } from "../types";
import { Button } from "./ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Checkbox } from "./ui/checkbox";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Separator } from "./ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";

type Rule = ConfigPayload["config"]["rules"][number];

interface Props {
  room: string;
  config: ConfigPayload["config"];
  state: StatePayload;
  events: TimelineEvent[];
  now: Date;
  onClose: () => void;
  onRuleChange: (room: string, index: number, fields: Record<string, unknown>) => void;
  onAddRule: (room: string) => void;
  onRemoveRule: (room: string, index: number) => void;
}

const CONDITIONS: Array<[string, string]> = [
  ["in_room_after", "after time"],
  ["dwell_gt", "longer than"],
  ["present_still_gt", "still for longer than"],
];

function RuleRow({
  room,
  index,
  rule,
  levels,
  onRuleChange,
  onRemoveRule,
}: {
  room: string;
  index: number;
  rule: Rule;
  levels: string[];
  onRuleChange: Props["onRuleChange"];
  onRemoveRule: Props["onRemoveRule"];
}) {
  const parsed = parseWhen(rule.when) ?? {
    condition: "dwell_gt" as const,
    time: null,
    minutes: 30,
  };

  const save = (patch: Record<string, unknown>) =>
    onRuleChange(room, index, {
      condition: patch.condition ?? parsed.condition,
      time: patch.time !== undefined ? patch.time : parsed.time,
      minutes: patch.minutes !== undefined ? patch.minutes : parsed.minutes,
      severity: patch.severity ?? rule.level,
      enabled: patch.enabled ?? rule.enabled !== false,
      persistent: patch.persistent ?? Boolean(rule.persistent),
    });

  return (
    <div className="flex flex-wrap items-center gap-2 py-2">
      <Select value={parsed.condition} onValueChange={(v) => save({ condition: v })}>
        <SelectTrigger className="w-36" size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {CONDITIONS.map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {parsed.condition === "in_room_after" ? (
        <Input
          className="w-20"
          placeholder="HH:MM"
          defaultValue={parsed.time || ""}
          onBlur={(e) => save({ time: e.target.value })}
        />
      ) : (
        <Input
          className="w-20"
          type="number"
          min={1}
          defaultValue={parsed.minutes != null ? String(parsed.minutes) : ""}
          onBlur={(e) => save({ minutes: Number(e.target.value) })}
        />
      )}
      <Select value={rule.level} onValueChange={(v) => save({ severity: v })}>
        <SelectTrigger className="w-28" size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {levels.map((level) => (
            <SelectItem key={level} value={level}>
              {level}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Label className="flex items-center gap-1 text-xs font-normal">
        <Checkbox
          checked={rule.enabled !== false}
          onCheckedChange={(v) => save({ enabled: v === true })}
        />
        enabled
      </Label>
      <Label className="flex items-center gap-1 text-xs font-normal">
        <Checkbox
          checked={Boolean(rule.persistent)}
          onCheckedChange={(v) => save({ persistent: v === true })}
        />
        persistent
      </Label>
      <Button
        variant="outline"
        size="sm"
        onClick={() => onRemoveRule(room, index)}
      >
        Remove
      </Button>
    </div>
  );
}

export function RoomPanel({
  room,
  config,
  state,
  events,
  now,
  onClose,
  onRuleChange,
  onAddRule,
  onRemoveRule,
}: Props) {
  const name = roomName(config, room);
  const rules = roomRules(config, room);
  const levels = config.levels || [];
  const segments = roomSegments(events, room).reverse();

  const stateLine =
    state.current_room === room && state.since
      ? `Occupied since ${formatSince(state.since, now)}`
      : state.occupied_rooms.includes(room)
        ? "Occupied"
        : state.room_last_seen[room]
          ? `Empty · last seen ${formatSince(state.room_last_seen[room], now)}`
          : "Empty · never seen";

  return (
    <Card size="sm" className="mt-3">
      <CardHeader>
        <CardTitle>{name}</CardTitle>
        <CardAction>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </CardAction>
        <CardDescription>{stateLine}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Rules
        </div>
        {rules.map((rule, index) => (
          <div key={`${room}-${index}`}>
            <RuleRow
              room={room}
              index={index}
              rule={rule}
              levels={levels}
              onRuleChange={onRuleChange}
              onRemoveRule={onRemoveRule}
            />
            {index < rules.length - 1 && <Separator />}
          </div>
        ))}
        <Button variant="outline" size="sm" className="mt-2" onClick={() => onAddRule(room)}>
          Add rule
        </Button>

        <div className="mb-1 mt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Today in this room
        </div>
        {!segments.length && (
          <div className="text-xs text-muted-foreground">No movement recorded today.</div>
        )}
        <div className="max-h-40 overflow-auto">
          {segments.map((segment, i) => {
            const dwell = segment.end
              ? formatDuration(new Date(segment.end).getTime() - new Date(segment.start).getTime())
              : formatDuration(now.getTime() - new Date(segment.start).getTime());
            return (
              <div key={i} className="text-xs text-muted-foreground">
                {formatSince(segment.start, now)} – {segment.end ? formatSince(segment.end, now) : "now"} · {dwell}
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}