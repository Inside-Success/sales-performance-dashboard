// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const { guard, sql } = vi.hoisted(() => ({ guard: vi.fn(), sql: vi.fn() }));
vi.mock("@/lib/rep-scoring/access", () => ({ requireRepScoringAdmin: guard }));
vi.mock("@neondatabase/serverless", () => ({ neon: () => sql }));
import TrainingClips from "@/app/manager/training-clips/page";
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.resetAllMocks(); });
const picks = ["Rae", "Jay"].map((rep, i) => ({ id: "clip-" + i, rep, topic: "Topic " + rep,
  date: "2026-11-20", show: "Reality TV", range: "1:01–2:01", duration: "1:00",
  moment: ["Cast asks for time.", "Rep agrees to reconnect."] }));
it("opens the exact video selected by the companion Sheet", async () => {
  sql.mockResolvedValue([{ picks, report_date: "2026-11-25", sheet_url: "https://example.org" }]);
  const { container } = render(await TrainingClips({ searchParams: Promise.resolve({ clip: "clip-1" }) }));
  expect(screen.getByRole("heading", { level: 1, name: "TrainingTube" })).toBeTruthy();
  expect(guard).toHaveBeenCalledOnce();
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  const links = screen.getAllByRole("link", { name: /Topic/ });
  expect(screen.getByRole("link", { name: "Play video: Topic Rae" })).toBe(links[0]);
  expect(screen.getByRole("link", { name: "Close video: Topic Jay" })).toBe(links[1]);
  expect(links[1].getAttribute("aria-expanded")).toBe("true");
  expect(container.querySelector("video")?.getAttribute("src")).toBe("/api/training-clips/clip-1");
  fireEvent.click(links[0]);
  expect(container.querySelectorAll("video")).toHaveLength(1);
  expect(container.querySelector("video")?.getAttribute("src")).toBe("/api/training-clips/clip-0");
  expect(play).toHaveBeenCalledOnce();
  expect(window.location.search).toBe("?report=2026-11-25&clip=clip-0");
  fireEvent.click(links[0]);
  expect(container.querySelector("video")).toBeNull();
});
it("filters the same report to one rep", async () => {
  sql.mockResolvedValue([{ picks, report_date: "2026-11-25", sheet_url: "https://example.org" }]);
  render(await TrainingClips({ searchParams: Promise.resolve({ rep: "Rae", report: "2026-11-25" }) }));
  expect(screen.getByText("Topic Rae")).toBeTruthy();
  expect(screen.queryByText("Topic Jay")).toBeNull();
});

it("keeps a deep link beyond the first group visible without opening other videos", async () => {
  const many = Array.from({ length: 35 }, (_, i) => ({ ...picks[0], id: "item-" + i }));
  sql.mockResolvedValue([{ picks: many }]);
  const { container } = render(await TrainingClips({ searchParams: Promise.resolve({ clip: "item-27" }) }));
  expect(container.querySelector("video")?.getAttribute("src")).toBe("/api/training-clips/item-27");
  expect(container.querySelectorAll("video")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Show more clips" }));
  expect(container.querySelectorAll("li[id]")).toHaveLength(35);
  expect(document.activeElement).toBe(document.getElementById("item-28")?.querySelector("a"));
  expect(screen.queryByRole("button", { name: "Show more clips" })).toBeNull();
});

it("defaults to the last seven call dates and preserves the rep on the next page", async () => {
  sql.mockResolvedValue([{ picks, total: 31, reps: ["Rae"] }]);
  render(await TrainingClips({ searchParams: Promise.resolve({ rep: "Rae" }) }));
  expect((screen.getByLabelText("Call date") as HTMLSelectElement).value).toBe("week");
  expect(screen.getByRole("link", { name: /More clips/ }).getAttribute("href")).toBe("?period=week&page=2&rep=Rae");
});

it("treats the All reps form value as an unfiltered database query", async () => {
  sql.mockResolvedValue([{ picks, reps: [], total: 2 }]);
  render(await TrainingClips({ searchParams: Promise.resolve({ period: "all", rep: "" }) }));
  expect(sql.mock.calls.at(-1)?.slice(1)).not.toContain("");
  expect(screen.getByText("2 clips")).toBeTruthy();
});
