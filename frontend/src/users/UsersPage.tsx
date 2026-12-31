import { Plus, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { getAccounts, type Account, type TeacherKind, type UserRole } from "../api/client";
import {
  accountPages,
  accountSpacesText,
  accountStatusName,
  accountTypeBadge,
  type AccountPageKind,
} from "./accountLabels";
import "./users.css";

const typeFilters: Array<{ value: UserRole | ""; label: string }> = [
  { value: "", label: "All" },
  { value: "admin", label: "Admin" },
  { value: "tutor", label: "Teacher" },
  { value: "student", label: "Student" },
  { value: "parent", label: "Parent" },
];

const kindFilters: Array<{ value: TeacherKind | ""; label: string }> = [
  { value: "", label: "All" },
  { value: "human", label: "Human" },
  { value: "ai", label: "AI" },
];

/**
 * The Users page (every account, filter by type) or one type's page (Teachers, Students, Parents).
 * Opening the page or changing a filter is one request.
 */
export function UsersPage({ kind }: { kind: AccountPageKind }) {
  const page = accountPages[kind];
  const navigate = useNavigate();
  const [chosenType, setChosenType] = useState<UserRole | "">("");
  const [teacherKind, setTeacherKind] = useState<TeacherKind | "">("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [users, setUsers] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  const type = page.type ?? (chosenType || undefined);
  const showKinds = type === "tutor";

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    getAccounts({ type, kind: showKinds ? teacherKind || undefined : undefined, search: search || undefined })
      .then((result) => {
        if (active) setUsers(result.users);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Unable to load users.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [type, showKinds, teacherKind, search, reload]);

  const filtered = Boolean(search || (!page.type && chosenType) || (showKinds && teacherKind));

  return (
    <section className="users-page">
      <div className="users-heading">
        <h1>{page.title}</h1>
        <Link className="primary-button" to={`${page.path}/new`}>
          <Plus aria-hidden="true" size={18} /> {page.addLabel}
        </Link>
      </div>

      <div className="users-toolbar">
        <label className="search-box">
          <Search aria-hidden="true" size={17} />
          <input
            aria-label="Search by name or email"
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Search by name or email"
            type="search"
            value={searchInput}
          />
        </label>
        {!page.type && (
          <div aria-label="Filter by type" className="users-chips" role="group">
            {typeFilters.map((filter) => (
              <button
                aria-pressed={chosenType === filter.value}
                className="users-chip"
                key={filter.value || "all"}
                onClick={() => {
                  setChosenType(filter.value);
                  if (filter.value !== "tutor") setTeacherKind("");
                }}
                type="button"
              >
                {filter.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {showKinds && (
        <div aria-label="Filter Teachers by kind" className="users-chips" role="group">
          {kindFilters.map((filter) => (
            <button
              aria-pressed={teacherKind === filter.value}
              className="users-chip"
              key={filter.value || "all"}
              onClick={() => setTeacherKind(filter.value)}
              type="button"
            >
              {filter.label}
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div aria-live="polite" className="users-state">Loading...</div>
      ) : error ? (
        <div className="users-state" role="alert">
          <strong>We couldn’t load this list.</strong>
          {error}
          <div>
            <button className="secondary-button" onClick={() => setReload((value) => value + 1)} type="button">
              Try again
            </button>
          </div>
        </div>
      ) : users.length === 0 ? (
        <div className="users-state">
          <strong>{filtered ? "No one matches" : `No ${page.title.toLowerCase()} yet`}</strong>
        </div>
      ) : (
        <div className="users-table-wrap">
          <table className="users-table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Type</th>
                <th scope="col">Email</th>
                <th scope="col">Spaces</th>
                <th scope="col">Status</th>
                <th scope="col"><span className="sr-only">Open</span></th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <th scope="row">{user.name}</th>
                  <td><span className="users-badge">{accountTypeBadge(user)}</span></td>
                  <td>{user.email}</td>
                  <td>{accountSpacesText(user)}</td>
                  <td><span className={`users-status ${user.status}`}>{accountStatusName(user.status)}</span></td>
                  <td>
                    <button
                      className="secondary-button users-open"
                      onClick={() => navigate(`/users/${user.id}`, { state: { from: page.path } })}
                      type="button"
                    >
                      Open
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
