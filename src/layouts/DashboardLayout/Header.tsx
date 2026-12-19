import { Dropdown, Avatar } from "antd";
import React from "react";
import {
  UserOutlined,
  LogoutOutlined,
  BellOutlined,
  SunOutlined,
  MoonOutlined,
  MenuOutlined,
  CrownOutlined,
} from "@ant-design/icons";
import ThemeToggle from "@/components/ThemeToggle";
import CalculatorButton from "@/components/Calculator/Calculator";
import NotificationBell from "@/components/NotificationBell/NotificationBell";
import DocumentSearch from "@/modules/document-links/DocumentSearch";
import { useDispatch, useSelector } from "react-redux";
import { logout } from "../../modules/auth/redux/authActions";
import { StorageService } from "@/storage";
import { RootState } from "@/app/store";
import { standingLabel, useStanding } from "@/permissions/standing";
import { useNavigate } from "react-router-dom";

interface HeaderBarProps {
  onMenuClick?: () => void;
}

const HeaderBar = ({ onMenuClick }: HeaderBarProps) => {
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const storageService = new StorageService();
  // The Profile page saves name/photo and fires this event so the header redraws at once.
  const [, redraw] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    window.addEventListener("samebook:profile", redraw);
    return () => window.removeEventListener("samebook:profile", redraw);
  }, []);
  let avatarSrc: string | undefined;
  try {
    avatarSrc = sessionStorage.getItem("user_avatar") || undefined;
  } catch {
    avatarSrc = undefined;
  }

  const handleLogout = () => {
    dispatch(logout());
  };

  const items = [
    {
      key: "profile",
      icon: <UserOutlined />,
      label: "My Profile",
      onClick: () => {
        // Navigate to profile page
        navigate("/app/profile");
      }
    },
    { type: "divider" as const },
    {
      key: "logout",
      icon: <LogoutOutlined />,
      label: "Logout",
      onClick: handleLogout,
      danger: true,
    },
  ];

  const companyName = JSON.parse(
    storageService.getItem(StorageService.STORAGE_KEYS.COMPANY_DETAILS) ?? "{}"
  );

  const userDetails = JSON.parse(
    storageService.getItem(StorageService.STORAGE_KEYS.USER_DETAILS) ?? "{}"
  );
  // "Super Admin · Admin", "Manager" … (falls back to the role saved at sign-in).
  const standing = useStanding();
  const roleText = standing.rank !== null || standing.platform ? standingLabel(standing) : userDetails.role?.[0];

  return (
    <header className="dashboard-header">
      {/* Hamburger — visible on mobile only */}
      <button
        className="hamburger-btn"
        onClick={onMenuClick}
        aria-label="Toggle sidebar"
      >
        <MenuOutlined />
      </button>

      <span className="header-company">{companyName?.name}</span>

      <div className="header-right">
        {/* Find any quotation / challan / invoice by any number on it (Ctrl/⌘ K) */}
        <DocumentSearch />

        {/* Calculator — popover on laptop, bottom sheet on mobile */}
        <CalculatorButton />

        {/* Theme toggle */}
        <div className="header-icon-btn">
          <ThemeToggle />
        </div>

        {/* Notifications (in-app, from any module) */}
        <NotificationBell />

        {/* Profile dropdown */}
        <Dropdown menu={{ items }} placement="bottomRight" trigger={["click"]}>
          <button className="profile-btn">
            <Avatar
              src={avatarSrc}
              icon={<UserOutlined />}
              size={30}
              style={{ background: "#e69138", flexShrink: 0 }}
            />
            <span className="profile-label">
              <span className="profile-name">{userDetails.firstName} {userDetails.lastName}</span>
              <span className="profile-role">{roleText}</span>
            </span>
            <CrownOutlined className="profile-chevron" />
          </button>
        </Dropdown>
      </div>
    </header>
  );
};

export default HeaderBar;