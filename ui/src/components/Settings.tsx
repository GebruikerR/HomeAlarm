import { useCallback, useEffect, useState } from "react";

import { fetchConfig, fetchSensors, postConfig } from "../api";
import {
  PLATFORMS,
  configToForm,
  formToConfig,
  validateForm,
  type ConfigForm,
  type FormErrors,
  type RawConfig,
} from "../rules";
import { Alert, AlertDescription } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { Checkbox } from "./ui/checkbox";
import { Input } from "./ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { Separator } from "./ui/separator";

const CONDITIONS = [
  { value: "in_room_after", label: "in room after" },
  { value: "dwell_gt", label: "longer than" },
  { value: "present_still_gt", label: "still for longer than" },
  { value: "temp_gt", label: "hotter than" },
] as const;

function hasErrors(errs: FormErrors): boolean {
  return Boolean(
    (errs.rooms && errs.rooms.length) ||
      (errs.sensors && errs.sensors.length) ||
      (errs.rules && Object.keys(errs.rules).length) ||
      (errs.multiperson && Object.keys(errs.multiperson).length) ||
      (errs.recipients && Object.keys(errs.recipients).length)
  );
}

export function Settings() {
  const [form, setForm] = useState<ConfigForm | null>(null);
  const [version, setVersion] = useState(0);
  const [entities, setEntities] = useState<string[]>([]);
  const [errors, setErrors] = useState<FormErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    const [cfg, sensors] = await Promise.all([
      fetchConfig(),
      fetchSensors().catch(() => ({ entities: [] as string[] })),
    ]);
    setVersion(cfg.config_version);
    setForm(configToForm(cfg.config as unknown as RawConfig));
    setEntities(sensors.entities || []);
    setSaved(false);
  }, []);

  useEffect(() => {
    load().catch((e: unknown) =>
      setSaveError(e instanceof Error ? e.message : "failed to load config")
    );
  }, [load]);

  const patch = (next: Partial<ConfigForm>) => {
    setForm((cur) => (cur ? { ...cur, ...next } : cur));
    setSaved(false);
  };

  async function save() {
    if (!form) return;
    const errs = validateForm(form);
    setErrors(errs);
    if (hasErrors(errs)) {
      setSaveError("Fix the invalid fields before saving.");
      return;
    }
    try {
      const res = await postConfig(
        formToConfig(form) as unknown as Record<string, unknown>,
        version
      );
      setVersion(res.config_version);
      setSaveError(null);
      setSaved(true);
    } catch (e) {
      const err = e as { status?: number; body?: { error?: string } };
      if (err.status === 409) {
        await load().catch(() => {});
        setSaveError("config changed while editing — reloaded, review and save again");
        return;
      }
      setSaveError(err.body?.error || "save failed");
    }
  }

  if (!form) {
    return (
      <div className="text-sm text-muted-foreground">
        {saveError || "loading..."}
      </div>
    );
  }

  const roomOptions = form.rooms.map((r) => r.id);

  return (
    <div className="flex flex-col gap-4">
      {saveError && (
        <Alert variant="destructive">
          <AlertDescription>{saveError}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Rooms & sensors</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {form.rooms.map((room, i) => (
            <div key={room.id} className="flex items-center gap-2">
              <span className="w-40 truncate text-muted-foreground">
                {room.id}
              </span>
              <Input
                className="w-48"
                value={room.name}
                aria-label={`room ${room.id} name`}
                onChange={(e) => {
                  const rooms = form.rooms.slice();
                  rooms[i] = { ...room, name: e.target.value };
                  patch({ rooms });
                }}
              />
              <label className="flex items-center gap-1.5">
                <Checkbox
                  checked={form.ignoreRooms.includes(room.id)}
                  onCheckedChange={(checked) =>
                    patch({
                      ignoreRooms:
                        checked === true
                          ? [...form.ignoreRooms, room.id]
                          : form.ignoreRooms.filter((r) => r !== room.id),
                    })
                  }
                />
                ignore
              </label>
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  patch({
                    rooms: form.rooms.filter((_, j) => j !== i),
                  })
                }
              >
                remove
              </Button>
            </div>
          ))}
          {form.ignoreRooms
            .filter((id) => !form.rooms.some((r) => r.id === id))
            .map((id) => (
              <div key={id} className="flex items-center gap-2">
                <span className="w-40 truncate text-muted-foreground">
                  {id}
                </span>
                <Input value={id} readOnly className="w-48" />
                <label className="flex items-center gap-1.5">
                  <Checkbox
                    checked
                    onCheckedChange={() =>
                      patch({
                        ignoreRooms: form.ignoreRooms.filter((r) => r !== id),
                      })
                    }
                  />
                  ignore
                </label>
                <span className="text-xs text-muted-foreground">
                  ignored room
                </span>
              </div>
            ))}
          <Separator />
          {form.sensors.map((sensor, i) => {
            const entityOptions = entities.includes(sensor.entity) || !sensor.entity
              ? entities
              : [sensor.entity, ...entities];
            return (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <Select
                  value={sensor.entity || ""}
                  onValueChange={(v) => {
                    const sensors = form.sensors.slice();
                    sensors[i] = { ...sensor, entity: String(v) };
                    patch({ sensors });
                  }}
                >
                  <SelectTrigger className="w-56" size="sm">
                    <SelectValue placeholder="entity" />
                  </SelectTrigger>
                  <SelectContent>
                    {entityOptions.map((e) => (
                      <SelectItem key={e} value={e}>
                        {e}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={sensor.room ?? ""}
                  onValueChange={(v) => {
                    const sensors = form.sensors.slice();
                    sensors[i] = {
                      ...sensor,
                      room: v ? String(v) : null,
                    };
                    patch({ sensors });
                  }}
                >
                  <SelectTrigger className="w-36" size="sm">
                    <SelectValue placeholder="room" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">none</SelectItem>
                    {roomOptions.map((r) => (
                      <SelectItem key={r} value={r}>
                        {r}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  className="w-32"
                  placeholder="zones"
                  aria-label={`sensor ${i} zones`}
                  value={sensor.zones.join(", ")}
                  onChange={(e) => {
                    const sensors = form.sensors.slice();
                    sensors[i] = {
                      ...sensor,
                      zones: e.target.value
                        .split(",")
                        .map((z) => z.trim())
                        .filter(Boolean),
                    };
                    patch({ sensors });
                  }}
                />
                <label className="flex items-center gap-1.5">
                  <Checkbox
                    checked={sensor.countPeople}
                    onCheckedChange={(checked) => {
                      const sensors = form.sensors.slice();
                      sensors[i] = {
                        ...sensor,
                        countPeople: checked === true,
                      };
                      patch({ sensors });
                    }}
                  />
                  count people
                </label>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    patch({
                      sensors: form.sensors.filter((_, j) => j !== i),
                    })
                  }
                >
                  remove
                </Button>
              </div>
            );
          })}
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() =>
              patch({
                sensors: [
                  ...form.sensors,
                  { entity: "", room: null, zones: [], countPeople: false },
                ],
              })
            }
          >
            add sensor
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Levels</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {form.levels.map((level, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                className="w-48"
                value={level}
                aria-label={`level ${i} name`}
                onChange={(e) => {
                  const levels = form.levels.slice();
                  levels[i] = e.target.value;
                  patch({ levels });
                }}
              />
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  patch({ levels: form.levels.filter((_, j) => j !== i) })
                }
              >
                remove
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => patch({ levels: [...form.levels, "new level"] })}
          >
            add level
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Rules</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {form.rules.map((rule, i) => {
            const update = (fields: Partial<typeof rule>) => {
              const rules = form.rules.slice();
              rules[i] = { ...rule, ...fields };
              patch({ rules });
            };
            return (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <Select
                  value={rule.room}
                  onValueChange={(v) => update({ room: String(v) })}
                >
                  <SelectTrigger className="w-36" size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {roomOptions.map((r) => (
                      <SelectItem key={r} value={r}>
                        {r}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={rule.condition}
                  onValueChange={(v) =>
                    update({ condition: v as typeof rule.condition })
                  }
                >
                  <SelectTrigger className="w-44" size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CONDITIONS.map((c) => (
                      <SelectItem key={c.value} value={c.value}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {rule.condition === "in_room_after" ? (
                  <Input
                    className="w-28"
                    placeholder="HH:MM"
                    aria-label={`rule ${i} time`}
                    value={rule.time ?? ""}
                    onChange={(e) => update({ time: e.target.value })}
                  />
                ) : rule.condition === "temp_gt" ? (
                  <Input
                    className="w-24"
                    type="number"
                    step="0.5"
                    aria-label={`rule ${i} degrees`}
                    value={rule.degrees ?? ""}
                    onChange={(e) =>
                      update({
                        degrees:
                          e.target.value === ""
                            ? null
                            : Number(e.target.value),
                      })
                    }
                  />
                ) : (
                  <Input
                    className="w-24"
                    type="number"
                    aria-label={`rule ${i} minutes`}
                    value={rule.minutes ?? ""}
                    onChange={(e) =>
                      update({
                        minutes:
                          e.target.value === ""
                            ? null
                            : Number(e.target.value),
                      })
                    }
                  />
                )}
                <Select
                  value={rule.level}
                  onValueChange={(v) => update({ level: String(v) })}
                >
                  <SelectTrigger className="w-32" size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {form.levels.map((l) => (
                      <SelectItem key={l} value={l}>
                        {l}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <label className="flex items-center gap-1.5">
                  <Checkbox
                    checked={rule.persistent}
                    onCheckedChange={(checked) =>
                      update({ persistent: checked === true })
                    }
                  />
                  persistent
                </label>
                <label className="flex items-center gap-1.5">
                  <Checkbox
                    checked={rule.enabled}
                    onCheckedChange={(checked) =>
                      update({ enabled: checked === true })
                    }
                  />
                  enabled
                </label>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    patch({ rules: form.rules.filter((_, j) => j !== i) })
                  }
                >
                  remove
                </Button>
                {errors.rules?.[`rules.${rule.room}.time`] && (
                  <span className="text-xs text-destructive">
                    {errors.rules[`rules.${rule.room}.time`]}
                  </span>
                )}
                {errors.rules?.[`rules.${rule.room}.minutes`] && (
                  <span className="text-xs text-destructive">
                    {errors.rules[`rules.${rule.room}.minutes`]}
                  </span>
                )}
                {errors.rules?.[`rules.${rule.room}.degrees`] && (
                  <span className="text-xs text-destructive">
                    {errors.rules[`rules.${rule.room}.degrees`]}
                  </span>
                )}
              </div>
            );
          })}
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() =>
              patch({
                rules: [
                  ...form.rules,
                  {
                    room: roomOptions[0] || "",
                    condition: "dwell_gt",
                    time: null,
                    minutes: 30,
                    degrees: null,
                    level: form.levels[form.levels.length - 1] || "normal",
                    persistent: false,
                    enabled: true,
                  },
                ],
              })
            }
          >
            add rule
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Multi-person</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <label className="flex items-center gap-2">
            confirm after
            <Input
              className="w-24"
              type="number"
              aria-label="confirm minutes"
              value={form.multiperson.confirm}
              onChange={(e) =>
                patch({
                  multiperson: {
                    ...form.multiperson,
                    confirm: Number(e.target.value),
                  },
                })
              }
            />
            minutes
          </label>
          <label className="flex items-center gap-2">
            back to single after
            <Input
              className="w-24"
              type="number"
              aria-label="back to single minutes"
              value={form.multiperson.backToSingle}
              onChange={(e) =>
                patch({
                  multiperson: {
                    ...form.multiperson,
                    backToSingle: Number(e.target.value),
                  },
                })
              }
            />
            minutes
          </label>
          <label className="flex items-center gap-2">
            alarm after (optional)
            <Input
              className="w-24"
              type="number"
              aria-label="alarm after minutes"
              value={form.multiperson.alarmAfter ?? ""}
              onChange={(e) =>
                patch({
                  multiperson: {
                    ...form.multiperson,
                    alarmAfter:
                      e.target.value === "" ? null : Number(e.target.value),
                  },
                })
              }
            />
            minutes
          </label>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recipients</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {form.recipients.map((rec, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                className="w-48"
                value={rec.name}
                aria-label={`recipient ${i} name`}
                onChange={(e) => {
                  const recipients = form.recipients.slice();
                  recipients[i] = { ...rec, name: e.target.value };
                  patch({ recipients });
                }}
              />
              <Select
                value={rec.via}
                onValueChange={(v) => {
                  const recipients = form.recipients.slice();
                  recipients[i] = { ...rec, via: String(v) };
                  patch({ recipients });
                }}
              >
                <SelectTrigger className="w-36" size="sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PLATFORMS.map((p) => (
                    <SelectItem key={p} value={p}>
                      {p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  patch({
                    recipients: form.recipients.filter((_, j) => j !== i),
                  })
                }
              >
                remove
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() =>
              patch({
                recipients: [
                  ...form.recipients,
                  { name: "", via: PLATFORMS[0] },
                ],
              })
            }
          >
            add recipient
          </Button>
        </CardContent>
      </Card>

      <div className="flex items-center gap-2">
        <Button onClick={save}>Save</Button>
        {saved && <Badge variant="outline">Saved</Badge>}
      </div>
    </div>
  );
}

export default Settings;