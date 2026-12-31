import "./users.css";

/** Home for Students and Parents. Their classes are listed here in a later phase. No request. */
export function MyClassesPage() {
  return (
    <section className="users-page">
      <div className="users-heading">
        <h1>My classes</h1>
      </div>
      <div className="users-state">
        <strong>No classes yet</strong>
      </div>
    </section>
  );
}
