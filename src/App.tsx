import { useEffect, type ReactElement } from 'react';
import { useHashRoute } from './router';
import { useStore } from './store';
import Footer from './components/Footer';
import Toast from './components/Toast';
import Home from './pages/Home';
import EditPage from './pages/Edit';
import AgentPage from './pages/Agent';
import TermsPage from './pages/Terms';
import PrivacyPage from './pages/Privacy';

export default function App() {
  const route = useHashRoute();
  const init = useStore((s) => s.init);

  useEffect(() => {
    init();
  }, [init]);

  let page: ReactElement;
  switch (route.path) {
    case '/edit':
      page = <EditPage />;
      break;
    case '/agent':
      page = <AgentPage />;
      break;
    case '/terms':
      page = <TermsPage />;
      break;
    case '/privacy':
      page = <PrivacyPage />;
      break;
    default:
      page = <Home />;
  }

  return (
    <div className="flex min-h-screen flex-col bg-ink text-fg">
      <main className="flex-1">{page}</main>
      <Footer />
      <Toast />
    </div>
  );
}