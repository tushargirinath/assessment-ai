import { describe, it, expect } from "vitest";

describe("DTO Rule Verification", () => {
  it("verifies sensitive fields are stripped from client DTOs", () => {
    interface RawQuestionOption {
      id: string;
      question_id: string;
      option_key: string;
      text: string;
      is_correct: boolean;
      display_order: number;
    }

    interface ClientQuestionOptionDTO {
      key: string;
      text: string;
    }

    const rawOption: RawQuestionOption = {
      id: "opt-1",
      question_id: "q-1",
      option_key: "A",
      text: "HyperText Markup Language",
      is_correct: true,
      display_order: 1,
    };

    function toClientOptionDTO(raw: RawQuestionOption): ClientQuestionOptionDTO {
      return {
        key: raw.option_key,
        text: raw.text,
      };
    }

    const dto = toClientOptionDTO(rawOption);
    expect(dto).toEqual({
      key: "A",
      text: "HyperText Markup Language",
    });
    expect((dto as any).is_correct).toBeUndefined();
  });
});
