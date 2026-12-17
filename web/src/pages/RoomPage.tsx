import { useParams, useSearchParams } from "react-router-dom";
import { Nav } from "../components/Nav";
import { Room } from "../components/Room";

export default function RoomPage() {
  const { id } = useParams();
  const [q] = useSearchParams();
  return (
    <>
      <Nav />
      <Room incidentId={id!} token={q.get("t") ?? undefined} />
    </>
  );
}
