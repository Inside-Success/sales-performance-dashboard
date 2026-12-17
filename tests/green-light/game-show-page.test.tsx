// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { GreenLightGenerator } from "@/components/green-light/green-light-generator";

// The Game Show choice on the rep page: a short form (name and type), one click, no review step.
const DOC = "https://docs.google.com/document/d/1AbCdEf_gh-123/edit";
const PDF = "https://docs.google.com/document/d/1AbCdEf_gh-123/export?format=pdf";

type Answer = { status?: number; body?: unknown; throws?: boolean };
function server(answers: Answer[]) {
  const sent: Record<string, unknown>[] = [];
  const fetchMock = vi.fn(async (path: RequestInfo | URL, init?: RequestInit) => {
    expect(String(path)).toBe("/api/green-light/game-show");
    sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    const answer = answers.shift() || { status: 500, body: {} };
    if (answer.throws) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status || 200, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { sent, fetchMock };
}
const MADE = { body: { ok: true, document_url: DOC, pdf_url: PDF, doc_title: "Game Show VIP x Jordan Example", folder: "Regular Rep" } };

const pickGameShow = () => fireEvent.click(screen.getByRole("radio", { name: "Game Show" }));
const nameBox = () => screen.getByLabelText("Prospect's full name") as HTMLInputElement;
const createButton = () => screen.getByRole("button", { name: /Create letter|Try again in/ }) as HTMLButtonElement;
const fill = (name: string, type?: "Standard" | "VIP") => {
  fireEvent.change(nameBox(), { target: { value: name } });
  if (type) fireEvent.click(screen.getByRole("radio", { name: type }));
};

beforeEach(() => {
  window.sessionStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("game show letter on the rep page", () => {
  it("shows only the name and the type, and brings the normal form back for any other show", () => {
    render(<GreenLightGenerator />);
    expect(screen.getByRole("textbox", { name: "Zoom recording link" })).toBeTruthy();
    pickGameShow();
    expect(screen.getByRole("radio", { name: "Game Show" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByRole("textbox", { name: "Zoom recording link" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: /Focus points/ })).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("button", { name: /Generate letter/ })).toBeNull();
    expect(screen.getByRole("radio", { name: "Standard" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("radio", { name: "VIP" }).getAttribute("aria-checked")).toBe("false");

    fireEvent.click(screen.getByRole("radio", { name: "Mansion of Money" }));
    expect(screen.getByRole("radio", { name: "Game Show" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("radio", { name: "Mansion of Money" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("textbox", { name: "Zoom recording link" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Generate letter/ })).toBeTruthy();
    expect(screen.queryByRole("radio", { name: "VIP" })).toBeNull();
  });

  it("asks for the name and the type before anything is sent, with no type picked by default", () => {
    const { fetchMock } = server([]);
    render(<GreenLightGenerator />);
    pickGameShow();
    fireEvent.click(createButton());
    expect(screen.getByRole("alert").textContent).toContain("full name");
    fill("Jordan Example");
    fireEvent.click(createButton());
    expect(screen.getByRole("alert").textContent).toContain("Pick Standard or VIP");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("makes the letter in one click and offers the PDF and the Google Doc", async () => {
    const { sent } = server([MADE]);
    render(<GreenLightGenerator />);
    pickGameShow();
    fill("  Jordan   Example ", "VIP");
    fireEvent.click(createButton());
    await waitFor(() => expect(screen.getByText("Game Show VIP x Jordan Example")).toBeTruthy());
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ prospect_name: "Jordan Example", package: "vip" });
    expect(String(sent[0].request_id)).toMatch(/^[A-Za-z0-9_-]{8,48}$/);
    expect((screen.getByRole("link", { name: /Download PDF/ }) as HTMLAnchorElement).href).toBe(PDF);
    expect((screen.getByRole("link", { name: /Open Google Doc/ }) as HTMLAnchorElement).href).toBe(DOC);

    // "Start a new letter" gives an empty game show form again.
    fireEvent.click(screen.getByRole("button", { name: /Start a new letter/ }));
    expect(nameBox().value).toBe("");
    expect(screen.getByRole("radio", { name: "VIP" }).getAttribute("aria-checked")).toBe("false");
  });

  it("sends the same request again after an error, and a new one for a different name or type", async () => {
    const failed = { status: 502, body: { ok: false, code: "failed", error: "Google was busy. Try again in a moment: a letter is never made twice." } };
    const { sent } = server([failed, MADE, MADE, MADE]);
    render(<GreenLightGenerator />);
    pickGameShow();
    fill("Jordan Example", "VIP");
    fireEvent.click(createButton());
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Google was busy"));
    // A plain failure does not lock the button.
    expect(createButton().disabled).toBe(false);
    fireEvent.click(createButton());
    await waitFor(() => expect(screen.getByText("Game Show VIP x Jordan Example")).toBeTruthy());
    expect(sent[1].request_id).toBe(sent[0].request_id);

    // The same name and type again (a slip, or after a refresh) still sends the same request.
    cleanup();
    render(<GreenLightGenerator />);
    pickGameShow();
    fill("Jordan Example", "VIP");
    fireEvent.click(createButton());
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2].request_id).toBe(sent[0].request_id);

    await waitFor(() => expect(screen.getByRole("button", { name: /Start a new letter/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Start a new letter/ }));
    fill("Jordan Example", "Standard");
    fireEvent.click(createButton());
    await waitFor(() => expect(sent).toHaveLength(4));
    expect(sent[3]).toMatchObject({ package: "standard" });
    expect(sent[3].request_id).not.toBe(sent[0].request_id);
  });

  it("holds the button after an answer that never came, then sends the same request", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const unknown = { status: 504, body: { ok: false, code: "unknown", error: "The letter service did not answer in time.", retry_after_seconds: 40 } };
    const { sent } = server([unknown, MADE]);
    render(<GreenLightGenerator />);
    pickGameShow();
    fill("Jordan Example", "VIP");
    fireEvent.click(createButton());
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("did not answer in time"));
    expect(createButton().disabled).toBe(true);
    expect(createButton().textContent).toMatch(/Try again in \d+ seconds/);
    fireEvent.click(createButton());
    fireEvent.keyDown(nameBox(), { key: "Enter" });
    expect(sent).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(41_000);
    });
    await waitFor(() => expect(createButton().disabled).toBe(false));
    fireEvent.click(createButton());
    await waitFor(() => expect(screen.getByText("Game Show VIP x Jordan Example")).toBeTruthy());
    expect(sent[1].request_id).toBe(sent[0].request_id);
  });

  it("also holds the button when the connection drops or the server answers with something unexpected", async () => {
    for (const answer of [{ throws: true }, { status: 504, body: "gateway timeout" }]) {
      window.sessionStorage.clear();
      const { sent } = server([answer]);
      render(<GreenLightGenerator />);
      pickGameShow();
      fill("Jordan Example", "Standard");
      fireEvent.click(createButton());
      await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
      expect(createButton().disabled).toBe(true);
      expect(createButton().textContent).toMatch(/Try again in 1\d\d seconds/);
      expect(sent).toHaveLength(1);
      cleanup();
    }
  });

  it("does not hold the button when the name is refused", async () => {
    const { sent } = server([{ status: 400, body: { ok: false, code: "invalid", error: "The name is too long to fit on one line of the letter." } }]);
    render(<GreenLightGenerator />);
    pickGameShow();
    fill("W".repeat(40), "VIP");
    fireEvent.click(createButton());
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("too long to fit on one line"));
    expect(createButton().disabled).toBe(false);
    expect(sent).toHaveLength(1);
  });
});
