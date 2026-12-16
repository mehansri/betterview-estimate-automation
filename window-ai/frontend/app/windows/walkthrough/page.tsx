import ProjectAccessGate from "@/components/ProjectAccessGate";
import WindowWalkthrough from "@/components/WindowWalkthrough";

export const metadata = {
  title: "Design windows · Betterview",
  description: "Design the house's windows with the customer in 3D, price every choice and make the estimate.",
};

type Params = { projectId?: string | string[]; w?: string | string[] };

/** `w`: a design made on the website's window designer, as in its link (betterview.ca/design/windows?w=...). */
export default function WindowWalkthroughPage({ searchParams }: { searchParams?: Params }) {
  const one = (value?: string | string[]) => (typeof value === "string" ? value : undefined);
  const projectId = one(searchParams?.projectId);
  return projectId ? <WindowWalkthrough projectId={projectId} start={one(searchParams?.w)} /> : <ProjectAccessGate product="window" />;
}
