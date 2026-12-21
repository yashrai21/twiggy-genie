import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { AppLayout } from "./components/Layout";
import { Spinner } from "./components/ui";
import "./index.css";
import { AuthProvider, useAuth } from "./lib/auth";
import { LiveProvider } from "./lib/live";
import { ThemeProvider } from "./lib/theme";
import { Login, Signup } from "./pages/Auth";
import Chat from "./pages/Chat";
import Explore from "./pages/Explore";
import Group, { Groups } from "./pages/Group";
import Landing from "./pages/Landing";
import { OrderDetail, Orders } from "./pages/Orders";
import Playground from "./pages/Playground";
import Profile from "./pages/Profile";
import Status from "./pages/Status";
import Restaurant from "./pages/Restaurant";

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="flex h-full items-center justify-center"><Spinner label="Loading your kitchen…" /></div>;
  return user ? <>{children}</> : <Navigate to="/login" replace />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
    <AuthProvider>
      <LiveProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/login" element={<Login />} />
            <Route path="/signup" element={<Signup />} />
            <Route path="/status" element={<Status />} />
            <Route path="/app" element={<RequireAuth><AppLayout /></RequireAuth>}>
              <Route index element={<Navigate to="chat" replace />} />
              <Route path="chat" element={<Chat />} />
              <Route path="explore" element={<Explore />} />
              <Route path="restaurants/:id" element={<Restaurant />} />
              <Route path="orders" element={<Orders />} />
              <Route path="orders/:id" element={<OrderDetail />} />
              <Route path="groups" element={<Groups />} />
              <Route path="groups/:code" element={<Group />} />
              <Route path="playground" element={<Playground />} />
              <Route path="profile" element={<Profile />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </LiveProvider>
    </AuthProvider>
    </ThemeProvider>
  </StrictMode>,
);
