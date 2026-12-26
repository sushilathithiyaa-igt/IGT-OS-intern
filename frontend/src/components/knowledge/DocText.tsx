import ReactMarkdown from 'react-markdown';

const H = ({ children }: { children?: React.ReactNode }) => <h3 className="mt-4 text-section font-semibold first:mt-0">{children}</h3>;
/** Document text: headings, lists, bold and links. Embedded HTML and pictures are not shown, so a document can never load or run anything. */
export default function DocText({ text }: { text: string }) {
  return <div className="grid grid-cols-1 gap-3 text-body leading-6 [overflow-wrap:anywhere] [&_li]:ml-5 [&_ol]:list-decimal [&_ul]:list-disc [&_li]:py-0.5">
    <ReactMarkdown skipHtml disallowedElements={['img']} components={{ h1: H, h2: H, h3: H, h4: H, a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline underline-offset-2">{children}</a> }}>{text}</ReactMarkdown></div>;
}
