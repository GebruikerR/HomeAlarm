import { renderHook, waitFor } from "@testing-library/react";
import { usePollingData } from "./usePollingData";

const mockFetchState = vi.fn();
const mockFetchTimeline = vi.fn();
const mockFetchConfig = vi.fn();

vi.mock("../api", () => ({
  fetchState: () => mockFetchState(),
  fetchTimeline: () => mockFetchTimeline(),
  fetchConfig: () => mockFetchConfig(),
}));

describe("usePollingData hook", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockFetchState.mockReset();
    mockFetchTimeline.mockReset();
    mockFetchConfig.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("returns initial state with null values", () => {
    const { result } = renderHook(() => usePollingData(10000));
    expect(result.current.state).toBeNull();
  });

  test("has refresh function", () => {
    const { result } = renderHook(() => usePollingData(10000));
    expect(typeof result.current.refresh).toBe("function");
  });
});
