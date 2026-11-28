import React from "react";
import ReactDOM from "react-dom/client";
import { RouterProvider } from "react-router-dom";
import router from "./app/router";
import { ThemeProvider } from "./contexts/ThemeContext";
import { UserProvider } from "./contexts/UserContext";
import "@fontsource-variable/inter";
import "@fontsource-variable/newsreader";
import "bootstrap/dist/css/bootstrap.min.css";
import "./index.css";
// Tailwind (tw: prefix, no Preflight) and the design tokens for the new UI: auth, viewer, export, toasts.
import "./styles/viewer.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ThemeProvider>
      <UserProvider>
        <RouterProvider router={router} />
      </UserProvider>
    </ThemeProvider>
  </React.StrictMode>
);
