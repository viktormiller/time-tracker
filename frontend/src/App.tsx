import { lazy, Suspense } from 'react';
import { Loader2 } from 'lucide-react';
import { AuthProvider } from './lib/AuthProvider';
import { useAuth } from './lib/auth';
import { ThemeProvider } from './hooks/ThemeProvider';
import { ToastProvider } from './hooks/ToastProvider';
import LoginForm from './components/LoginForm';

// Code-split the authenticated dashboard so initial load / login only downloads the tiny shell
const AuthenticatedApp = lazy(() => import('./components/AuthenticatedApp'));

function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <ToastProvider>
          <AppContent />
        </ToastProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

function AppContent() {
  const { isAuthenticated, logout } = useAuth();

  if (!isAuthenticated) {
    return <LoginForm />;
  }

  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
          <Loader2 size={32} className="animate-spin text-indigo-600 dark:text-indigo-400" />
        </div>
      }
    >
      <AuthenticatedApp logout={logout} />
    </Suspense>
  );
}

export default App;
