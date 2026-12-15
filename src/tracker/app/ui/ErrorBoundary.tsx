import { Component, type ReactNode } from 'react';
import { store } from '../state/store';
import { Button, EmptyState } from './primitives';

/**
 * Keeps a problem in one part of the app (usually one damaged record) from blanking all of it.
 * The part is tried again when `resetKey` changes or the data does, for example after an undo or
 * when someone else corrects the record.
 */
export class ErrorBoundary extends Component<{ resetKey: string; quiet?: boolean; onError?: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  private stop: (() => void) | null = null;
  private data: unknown = null;

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidMount() {
    this.stop = store.subscribe(() => {
      if (this.state.failed && store.data !== this.data) this.retry();
    });
  }

  componentDidCatch() {
    this.data = store.data;
    this.props.onError?.();
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.retry();
  }

  componentWillUnmount() {
    this.stop?.();
  }

  retry = () => this.setState({ failed: false });

  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.quiet) return null;
    return (
      <div className="page" role="alert">
        <EmptyState title="This page could not be shown" action={<Button onClick={this.retry}>Try again</Button>}>
          Your data is still saved. If this started right after a change, undo it. Otherwise reload the site.
        </EmptyState>
      </div>
    );
  }
}
