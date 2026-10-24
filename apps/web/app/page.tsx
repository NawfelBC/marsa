import { DATA_LOCATION_STATEMENT } from '@marsa/core/copy';
import { Brand, Button, Card, Stack } from '@marsa/ui';

// Placeholder until the landing page (M12, design/screens/site).
export default function HomePage() {
  return (
    <main className="m-page" style={{ display: 'grid', placeItems: 'center' }}>
      <Card style={{ maxWidth: 520, width: '100%' }}>
        <Stack gap={16}>
          <Brand />
          <h1 className="m-h1">Your team, with an AI crew working beside it.</h1>
          <p className="m-sub">{DATA_LOCATION_STATEMENT}</p>
          <div>
            <Button variant="primary" href="/login">
              Sign in
            </Button>
          </div>
        </Stack>
      </Card>
    </main>
  );
}
