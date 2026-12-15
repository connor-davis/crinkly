// A collapsible panel: a title you click to open or close the content.
import type { ReactNode } from "react";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "./ui/accordion";

// A single-item accordion. The title opens and closes the children.
export function Disclosure({
  title,
  children,
  className,
}: {
  title: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Accordion type="single" collapsible className={className}>
      <AccordionItem value="panel">
        <AccordionTrigger>{title}</AccordionTrigger>
        <AccordionContent className="disclosureBody">
          {children}
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
