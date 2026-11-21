import { useInView } from '@/hooks/use-in-view';
import { cn } from '@/lib/utils';

interface ScrollRevealProps {
  children?: React.ReactNode;
  className?: string;
  delay?: number;
  as?: React.ElementType;
}

export function ScrollReveal({
  children,
  className,
  delay = 0,
  as: Component = 'div',
}: ScrollRevealProps) {
  const { ref, revealState } = useInView();

  const revealClassName =
    revealState === 'hidden'
      ? 'reveal-hidden'
      : revealState === 'revealed'
        ? 'reveal-visible'
        : undefined;

  return (
    <Component
      ref={ref}
      data-scroll-reveal={revealState}
      className={cn(revealClassName, className)}
      style={
        revealState === 'revealed' && delay > 0
          ? { animationDelay: `${delay}ms` }
          : undefined
      }
    >
      {children}
    </Component>
  );
}
