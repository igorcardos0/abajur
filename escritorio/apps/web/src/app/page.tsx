import { BuildingScreen } from '@/components/building/building-screen';

// Static shell; the screen is a client leaf (data comes from the IPC data layer in the browser).
export default function HomePage() {
  return <BuildingScreen />;
}
