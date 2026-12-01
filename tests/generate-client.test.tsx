import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { GenerateClient } from "@/app/assessments/[id]/generate/generate-client";

// Mock next/navigation
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
  }),
}));

describe("GenerateClient UI Polish & Progress Line", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders database library extraction, AI generation cards, and progress line", async () => {
    // Mock fetch for availability
    global.fetch = vi.fn((url: string) => {
      if (url.includes("/availability")) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              libraryCount: 5,
              availableLibraryCount: 5,
              neededAiCount: 15,
              requestedCount: 20,
            }),
        });
      }
      if (url.includes("/generate")) {
        // Return unresolved or delayed promise so loading UI stays visible
        return new Promise(() => {});
      }
      return Promise.reject(new Error("Unknown route"));
    }) as any;

    const mockAssessment = {
      id: "asmt_test_123",
      flow: "ROLE_BASED",
      areaName: "Marketing",
      jobTitleName: "Content Writer",
      difficulty: "MEDIUM",
      requestedCount: 20,
      previewEnabled: true,
      status: "CONFIGURING",
    };

    render(<GenerateClient assessment={mockAssessment} />);

    // Verify title and labels
    expect(screen.getByText("Assembling your assessment")).toBeDefined();
    expect(screen.getByText("Database library")).toBeDefined();
    expect(screen.getByText("AI generation")).toBeDefined();

    // Verify breakdown counts from availability
    await waitFor(() => {
      expect(screen.getByText("5 questions")).toBeDefined();
      expect(screen.getByText("15 questions")).toBeDefined();
    });

    // Verify question counter text
    expect(screen.getByText(/Generated/)).toBeDefined();
    expect(screen.getByText("20")).toBeDefined();
  });
});
