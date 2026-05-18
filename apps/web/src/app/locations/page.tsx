import { Header } from '@/components/Header';
import { LocationsView } from '@/components/LocationsView';

export const dynamic = 'force-dynamic';

export default function LocationsPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-4">
        <LocationsView />
      </main>
    </div>
  );
}
