import DoorWalkthrough from "@/components/DoorWalkthrough";
import ProjectAccessGate from "@/components/ProjectAccessGate";

export const metadata = {
  title: "Design a door · Betterview",
  description: "Design an entry door with the customer, price it and make the estimate.",
};

/** `change`: a door on the estimate to open again, by its id; anything else opens the only one, or asks which. */
export default function DoorWalkthroughPage({ searchParams }: { searchParams?: { projectId?: string | string[]; change?: string | string[] } }) {
  const one = (value?: string | string[]) => (typeof value === "string" ? value : undefined);
  const projectId = one(searchParams?.projectId);
  return projectId ? <DoorWalkthrough projectId={projectId} change={one(searchParams?.change)} /> : <ProjectAccessGate product="door" />;
}
