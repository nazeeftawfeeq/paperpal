import { describe, expect, it } from "vitest";

import { movedLabel, moveSubject, movingLabel } from "./moveProgress";

describe("move progress toast wording", () => {
  it("names what is moving", () => {
    expect(moveSubject({ docs: 1, folders: 0 })).toBe("paper");
    expect(moveSubject({ docs: 3, folders: 0 })).toBe("3 papers");
    expect(moveSubject({ docs: 0, folders: 1 })).toBe("folder");
    expect(moveSubject({ docs: 0, folders: 2 })).toBe("2 folders");
    expect(moveSubject({ docs: 2, folders: 1 })).toBe("3 items");
  });

  it("shows a live count only when several items move", () => {
    expect(movingLabel({ docs: 1, folders: 0 }, 0, "Thesis")).toBe("Moving paper to Thesis…");
    expect(movingLabel({ docs: 3, folders: 2 }, 2, "Thesis")).toBe("Moving 5 items to Thesis… 2 of 5");
    expect(movingLabel({ docs: 2, folders: 0 }, 9, "My Library")).toBe(
      "Moving 2 papers to My Library… 2 of 2",
    );
  });

  it("reports full and partial results", () => {
    expect(movedLabel({ docs: 1, folders: 0 }, 1, "Thesis")).toBe("Document moved to Thesis");
    expect(movedLabel({ docs: 0, folders: 1 }, 1, "My Library")).toBe("Folder moved to My Library");
    expect(movedLabel({ docs: 2, folders: 1 }, 3, "Thesis")).toBe("Moved 3 items to Thesis");
    expect(movedLabel({ docs: 4, folders: 0 }, 4, "Thesis")).toBe("Moved 4 papers to Thesis");
    expect(movedLabel({ docs: 2, folders: 1 }, 2, "Thesis")).toBe("Moved 2 of 3 items to Thesis");
  });
});
