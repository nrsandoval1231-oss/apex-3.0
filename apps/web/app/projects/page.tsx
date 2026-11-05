import "../../components/records.css";
import { ProjectList } from "../../components/record-list";
import { PageHeader } from "../../components/ui";

export default function ProjectsPage() {
  return (
    <>
      <PageHeader
        title="Projects"
        description="A clear view of active work, upcoming milestones and blockers."
      />
      <ProjectList />
    </>
  );
}
