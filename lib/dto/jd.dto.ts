import { SkillDTO } from "./catalog.dto";

export interface JobDescriptionDTO {
  id: string;
  jobTitleId: string;
  title: string;
  content: string;
  source: "LIBRARY" | "AI_GENERATED" | "USER_PASTED";
  experienceLevel: string | null;
  isDefault: boolean;
  createdAt: string;
  skills: SkillDTO[];
}

export interface FinalSkillsGroupedDTO {
  userSelectedSkills: SkillDTO[];
  jdSkills: SkillDTO[];
  fallbackSkills: SkillDTO[];
  allSkills: SkillDTO[];
  usedFallback: boolean;
}
