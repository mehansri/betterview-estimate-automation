import DoorWalkthrough from "@/components/DoorWalkthrough";
import ProjectAccessGate from "@/components/ProjectAccessGate";

export const metadata = {
  title: "Design a door · Betterview",
  description: "Design an entry door with the customer, price it and make the estimate.",
};

export default function DoorWalkthroughPage({ searchParams }: { searchParams?: { projectId?: string | string[] } }) {
  const projectId = typeof searchParams?.projectId === "string" ? searchParams.projectId : undefined;
  return projectId ? <DoorWalkthrough projectId={projectId} /> : <ProjectAccessGate product="door" />;
}
