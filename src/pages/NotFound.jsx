import { Link } from 'react-router-dom';
import { Empty } from '@/components/ui';

export default function NotFound() {
  return <Empty title="Page not found" text="That page doesn't exist." action={<Link to="/" className="btn-primary">Go to rankings</Link>} />;
}
