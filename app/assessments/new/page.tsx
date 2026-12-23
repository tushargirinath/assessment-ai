import { getCurrentUser } from "@/lib/auth";
import { isCandidateCodingRequiresLibrary } from "@/lib/catalog/coding-availability";
import { NewAssessmentClient } from "./new-assessment-client";

export default async function NewAssessmentPage() {
  const user = await getCurrentUser();
  return (
    <NewAssessmentClient
      userEmail={user?.email}
      codingRequiresLibrary={isCandidateCodingRequiresLibrary()}
    />
  );
}
