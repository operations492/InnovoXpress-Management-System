import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { DistanceField, type SavedDistance } from '../components/DistanceField';

/**
 * The billable distance shown on the consignment form. Read-only, and frugal:
 * the routing engine is metered, so the saved figure is reused while the pins
 * are unchanged and a preview is asked for only when they differ.
 */

const PICKUP = { lat: 43.6532, lng: -79.3832 };
const DROP = { lat: 43.589, lng: -79.6441 };

let spy: MockInstance;

function renderField(props: Parameters<typeof DistanceField>[0]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <DistanceField {...props} />
    </QueryClientProvider>,
  );
}

const pinned = {
  dispatchLat: PICKUP.lat,
  dispatchLng: PICKUP.lng,
  destLat: DROP.lat,
  destLng: DROP.lng,
};

beforeEach(() => {
  spy = vi.spyOn(api, 'previewDistance');
});

afterEach(() => {
  spy.mockRestore();
});

describe('DistanceField', () => {
  it('asks for both pins and makes no request while one is missing', async () => {
    renderField({ dispatchLat: PICKUP.lat, dispatchLng: PICKUP.lng, destLat: null, destLng: null });

    expect(screen.getByRole('status', { name: 'Billable distance' })).toHaveTextContent(
      'Set both map pins to see the distance.',
    );
    // Not an input: there is nothing for the operator to type into.
    expect(screen.queryByRole('textbox')).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(spy).not.toHaveBeenCalled();
  });

  it('shows the saved distance without a request while the pins are the ones it was measured for', async () => {
    const saved: SavedDistance = {
      km: 8.5,
      // Equal at 6 decimals — float noise below that must not cost a call.
      dispatchLat: PICKUP.lat + 1e-8,
      dispatchLng: PICKUP.lng,
      destLat: DROP.lat,
      destLng: DROP.lng - 1e-8,
    };
    renderField({ ...pinned, saved });

    expect(screen.getByRole('status', { name: 'Billable distance' })).toHaveTextContent('8.50 km');
    await new Promise((r) => setTimeout(r, 20));
    expect(spy).not.toHaveBeenCalled();
  });

  it('previews the distance once for new pins', async () => {
    spy.mockResolvedValue({ distanceKm: 12.43, distanceM: 12430, available: true, message: null });
    const saved: SavedDistance = { km: 8.5, dispatchLat: 43.7, dispatchLng: -79.4, destLat: DROP.lat, destLng: DROP.lng };
    renderField({ ...pinned, saved });

    expect(screen.getByRole('status', { name: 'Billable distance' })).toHaveTextContent('Measuring…');
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Billable distance' })).toHaveTextContent('12.43 km'),
    );
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(PICKUP, DROP);
  });

  it("shows the engine's message when it cannot measure", async () => {
    spy.mockResolvedValue({
      distanceKm: null,
      distanceM: null,
      available: false,
      message: 'Routing is unavailable right now.',
    });
    renderField(pinned);

    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Billable distance' })).toHaveTextContent(
        'Routing is unavailable right now.',
      ),
    );
  });

  it('says it will be measured on save when the request fails', async () => {
    spy.mockRejectedValue(new Error('network'));
    renderField(pinned);

    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Billable distance' })).toHaveTextContent(
        "Couldn't measure the distance — it will be measured when the order is saved.",
      ),
    );
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
