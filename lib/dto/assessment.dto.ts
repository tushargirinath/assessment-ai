import {
  AssessmentFlow,
  AssessmentMode,
  AssessmentStatus,
  Difficulty,
  ExperienceLevel,
} from "../constants";
import { SkillDTO } from "./catalog.dto";

export interface AssessmentConfigDTO {
  id: string;
  userId: string;
  flow: AssessmentFlow;
  mode: AssessmentMode;
  status: AssessmentStatus;
  categoryId: string;
  areaOfInterestId: string;
  jobTitleId: string | null;
  difficulty: Difficulty;
  experienceLevel: ExperienceLevel | null;
  requestedCount: number;
  previewEnabled: boolean;
  timeLimitSeconds?: number | null;
  createdAt: string;
  skills: Array<{
    id: string;
    skillId: string;
    origin: string;
    skill: SkillDTO;
  }>;
}
