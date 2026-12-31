import * as React from "react";

export const Separator = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>((props, ref) => (
  <div
    ref={ref}
    className="h-0.5 bg-gray-200 w-full"
    {...props}
  />
));
Separator.displayName = "Separator";