import { AdminLayout } from './AdminLayout';
import { FeatureModulesHub } from '../../../components/FeatureModulesHub';

export function AdminModulesPage() {
  return (
    <AdminLayout
      title="Modules & Feature Switches"
      subtitle="Module selection, ON/OFF switches and module pricing live here, separate from Live Pricing & Plans."
    >
      <FeatureModulesHub mode="SUPER_ADMIN" />
    </AdminLayout>
  );
}
