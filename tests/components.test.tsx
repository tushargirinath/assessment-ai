import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Stepper } from "@/components/ui/stepper";
import { EmptyState } from "@/components/ui/empty-state";

describe("Design System Components", () => {
  it("renders Button with primary variant", () => {
    render(<Button>Click me</Button>);
    const btn = screen.getByRole("button", { name: /click me/i });
    expect(btn).toBeDefined();
    expect(btn.className).toContain("bg-brand-600");
  });

  it("renders Card with title", () => {
    render(
      <Card>
        <CardTitle>Test Assessment</CardTitle>
      </Card>
    );
    expect(screen.getByText("Test Assessment")).toBeDefined();
  });

  it("renders Stepper correctly", () => {
    const steps = [
      { id: "1", label: "Select Flow" },
      { id: "2", label: "Setup" },
      { id: "3", label: "Preview" },
    ];
    render(<Stepper steps={steps} currentStepIndex={1} />);
    expect(screen.getByText("Select Flow")).toBeDefined();
    expect(screen.getByText("Setup")).toBeDefined();
  });

  it("renders EmptyState with title and description", () => {
    render(
      <EmptyState
        title="No items found"
        description="Try adjusting your filters"
      />
    );
    expect(screen.getByText("No items found")).toBeDefined();
    expect(screen.getByText("Try adjusting your filters")).toBeDefined();
  });
});
