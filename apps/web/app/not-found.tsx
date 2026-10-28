import { Brand, Button, Card, Stack } from '@marsa/ui/legacy';

export default function NotFound() {
  return (
    <main className="m-page" style={{ display: 'grid', placeItems: 'center' }}>
      <Card style={{ maxWidth: 440, width: '100%' }}>
        <Stack gap={14}>
          <Brand />
          <h1 className="m-h2">This page doesn&apos;t exist</h1>
          <p className="m-sub">The link may be old, or you may not have access to it.</p>
          <div>
            <Button href="/">Go to the home page</Button>
          </div>
        </Stack>
      </Card>
    </main>
  );
}
