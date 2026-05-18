import { GlobalView } from '@/components/GlobalView';
import { Header } from '@/components/Header';

export const dynamic = 'force-dynamic';

export default function Page() {
  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main className="flex-1">
        <GlobalView />
      </main>
    </div>
  );
}
