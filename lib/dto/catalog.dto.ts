import { AssessmentClassification, AssessmentFlow } from "../constants";

export interface CategoryDTO {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  displayOrder: number;
  areas: AreaOfInterestDTO[];
}

export interface AreaOfInterestDTO {
  id: string;
  categoryId: string;
  name: string;
  slug: string;
  assessmentClassification: AssessmentClassification;
  description: string | null;
  displayOrder: number;
  jobTitles?: JobTitleDTO[];
}

export interface JobTitleDTO {
  id: string;
  areaOfInterestId: string;
  name: string;
  slug: string;
  assessmentFlow: AssessmentFlow;
  supportsCodingMode: boolean;
  codingAvailable?: boolean;
  description: string | null;
}

export interface SkillDTO {
  id: string;
  name: string;
  normalizedName: string;
  slug: string;
  groupName: string | null;
  description: string | null;
}
