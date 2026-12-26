import DevContent from '@/components/development/DevContent';
import PageHeader from '@/components/ui/PageHeader';

export default function DevelopmentPage() {
  return (
    <div className="w-full max-w-[1600px] mx-auto pb-10">
      <PageHeader title="Development" subtitle="Delivery status of development projects, plus repositories, activity and architecture." />
      <DevContent />
    </div>
  );
}
