import { Users } from "lucide-react";

type Person = {
  id: number;
  username: string;
  email?: string;
  first_name?: string;
  last_name?: string;
};

type CollaboratorInfo = {
  user: Person;
  role: "owner" | "viewer" | "commenter";
};

type CollaboratorAvatarsProps = {
  collaborators: CollaboratorInfo[];
  onClick: () => void;
  maxVisible?: number;
};

const getInitials = (person: Person) => {
  const firstName = person.first_name;
  const lastName = person.last_name;

  if (firstName && lastName) {
    return (firstName[0] + lastName[0]).toUpperCase();
  }
  if (firstName) {
    return firstName.substring(0, 2).toUpperCase();
  }
  return person.username.substring(0, 2).toUpperCase();
};

const getDisplayName = (person: Person) => {
  if (person.first_name && person.last_name) {
    return `${person.first_name} ${person.last_name}`;
  }
  if (person.first_name) {
    return person.first_name;
  }
  return person.username;
};

const getRoleColor = (role: "owner" | "viewer" | "commenter") => {
  switch (role) {
    case "owner":
      return "#10b981"; // green
    case "commenter":
      return "#3b82f6"; // blue
    case "viewer":
      return "#6b7280"; // gray
    default:
      return "#3b82f6";
  }
};

export function CollaboratorAvatars({
  collaborators,
  onClick,
  maxVisible = 3,
}: CollaboratorAvatarsProps) {
  if (collaborators.length === 0) {
    return null;
  }

  const visibleCollaborators = collaborators.slice(0, maxVisible);
  const remainingCount = collaborators.length - maxVisible;

  return (
    <div
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        cursor: "pointer",
        gap: "0",
        position: "relative",
      }}
      title={`${collaborators.length} ${collaborators.length === 1 ? "person has" : "people have"} access - Click to view`}
    >
      {visibleCollaborators.map((collab, index) => {
        const initials = getInitials(collab.user);
        const displayName = getDisplayName(collab.user);
        const bgColor = getRoleColor(collab.role);

        return (
          <div
            key={collab.user.id}
            style={{
              width: 28,
              height: 28,
              borderRadius: "50%",
              backgroundColor: bgColor,
              color: "white",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "0.65rem",
              fontWeight: 600,
              border: "2px solid white",
              marginLeft: index > 0 ? "-8px" : "0",
              position: "relative",
              zIndex: visibleCollaborators.length - index,
              transition: "transform 0.15s ease, box-shadow 0.15s ease",
            }}
            title={`${displayName} (${collab.role})`}
            onMouseEnter={(e) => {
              e.currentTarget.style.transform = "translateY(-2px) scale(1.05)";
              e.currentTarget.style.boxShadow = "0 2px 8px rgba(0,0,0,0.15)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.transform = "translateY(0) scale(1)";
              e.currentTarget.style.boxShadow = "none";
            }}
          >
            {initials}
          </div>
        );
      })}

      {remainingCount > 0 && (
        <div
          style={{
            width: 28,
            height: 28,
            borderRadius: "50%",
            backgroundColor: "#9ca3af",
            color: "white",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: "0.65rem",
            fontWeight: 600,
            border: "2px solid white",
            marginLeft: "-8px",
            position: "relative",
            zIndex: 0,
            transition: "transform 0.15s ease, box-shadow 0.15s ease",
          }}
          title={`+${remainingCount} more`}
          onMouseEnter={(e) => {
            e.currentTarget.style.transform = "translateY(-2px) scale(1.05)";
            e.currentTarget.style.boxShadow = "0 2px 8px rgba(0,0,0,0.15)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.transform = "translateY(0) scale(1)";
            e.currentTarget.style.boxShadow = "none";
          }}
        >
          +{remainingCount}
        </div>
      )}
    </div>
  );
}
