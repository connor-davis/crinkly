// Turns the static FAQ list on the rules page into an interactive accordion.
import { createRoot } from "react-dom/client";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "../../components/ui/accordion";

// The FAQ container on the page. It is missing on other pages, so the code checks first.
const section = document.getElementById("questions");
if (section) {
  // Answers come from our static, crawlable HTML and remain readable without JS.
  const questions = Array.from(section.querySelectorAll("article"), (item) => ({
    title: item.querySelector("h3")!.textContent,
    answer: Array.from(item.querySelector("p")!.childNodes, (node, index) =>
      node instanceof HTMLAnchorElement ? (
        <a key={index} href={node.getAttribute("href") ?? ""}>
          {node.textContent}
        </a>
      ) : (
        node.textContent
      ),
    ),
  }));

  // Replace the static list with the accordion. The first answer starts open.
  createRoot(section).render(
    <Accordion type="multiple" defaultValue={["0"]}>
      {questions.map(({ title, answer }, i) => (
        <AccordionItem key={title} value={String(i)}>
          <AccordionTrigger>{title}</AccordionTrigger>
          <AccordionContent>
            <p>{answer}</p>
          </AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>,
  );
}
