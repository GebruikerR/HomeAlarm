import { parseWhen, whenString, configToForm, formToConfig, validateForm } from "./rules";

describe("rules helpers", () => {
  test("parseWhen parses after HH:MM", () => {
    const result = parseWhen("after 09:30");
    expect(result).toEqual({ condition: "in_room_after", time: "09:30", minutes: null, degrees: null });
  });

  test("parseWhen parses longer than Xm", () => {
    const result = parseWhen("longer than 60m");
    expect(result).toEqual({ condition: "dwell_gt", time: null, minutes: 60, degrees: null });
  });

  test("parseWhen parses still for longer than Xm", () => {
    const result = parseWhen("still for longer than 120m");
    expect(result).toEqual({ condition: "present_still_gt", time: null, minutes: 120, degrees: null });
  });

  test("whenString creates correct string for in_room_after", () => {
    expect(whenString("in_room_after", "09:30", null)).toBe("after 09:30");
  });

  test("whenString creates correct string for dwell_gt", () => {
    expect(whenString("dwell_gt", null, 60)).toBe("longer than 60m");
  });

  test("configToForm converts raw config to form model", () => {
    const raw = {
      rooms: { bedroom: { name: "Bedroom" } },
      sensors: [{ entity: "binary_sensor.bed", room: "bedroom", zones: ["bed"], count_people: true }],
      levels: ["normal", "urgent"],
      rules: [{ room: "bedroom", when: "after 09:30", level: "urgent", persistent: true }],
    };
    const form = configToForm(raw);
    expect(form.rooms).toEqual([{ id: "bedroom", name: "Bedroom" }]);
    expect(form.sensors[0].entity).toBe("binary_sensor.bed");
    expect(form.rules[0].condition).toBe("in_room_after");
    expect(form.rules[0].time).toBe("09:30");
  });

  test("formToConfig converts form model back to raw", () => {
    const form = {
      rooms: [{ id: "bedroom", name: "Bedroom" }],
      sensors: [{ entity: "binary_sensor.bed", room: "bedroom", zones: ["bed"], countPeople: true }],
      levels: ["normal", "urgent"],
      rules: [{ room: "bedroom", when: "", condition: "in_room_after" as const, time: "09:30", minutes: null, level: "urgent", persistent: true, enabled: true }],
      multiperson: { confirm: 5, backToSingle: 10, alarmAfter: null, alarmBetween: null },
      recipients: [],
    };
    const raw = formToConfig(form);
    expect(raw.rooms?.bedroom).toEqual({ name: "Bedroom" });
    expect(raw.rules?.[0].when).toBe("after 09:30");
  });

  test("validateForm catches invalid time", () => {
    const form = {
      rooms: [{ id: "bed", name: "Bed" }],
      sensors: [],
      levels: ["normal", "urgent"],
      rules: [{ room: "bed", when: "", condition: "in_room_after" as const, time: "99:99", minutes: null, level: "urgent", persistent: false, enabled: true }],
      multiperson: { confirm: 5, backToSingle: 10, alarmAfter: null, alarmBetween: null },
      recipients: [],
    };
    const errors = validateForm(form);
    expect(errors.rules).toBeDefined();
  });

  // New test for hotter than parsing
  test("parseWhen parses hotter than 28°", () => {
    const result = parseWhen("hotter than 28°");
    expect(result).toEqual({ condition: "temp_gt", time: null, minutes: null, degrees: 28 });
  });

  test("whenString creates correct string for temp_gt", () => {
    expect(whenString("temp_gt", null, null, 28.5)).toBe("hotter than 28.5°");
  });
});