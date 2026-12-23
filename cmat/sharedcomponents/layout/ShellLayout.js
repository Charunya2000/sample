'use client';

import Topbar from './Topbar';
import Sidebar from './Sidebar';
import { SessionProvider } from '../../config/SessionContext';

export default function ShellLayout({ children }) {
  return (
    <SessionProvider>
      <div className="kp-shell">
        <Topbar />
        <div className="kp-body">
          <Sidebar />
          <main className="kp-chat">
            {children}
          </main>
        </div>
      </div>
    </SessionProvider>
  );
}
