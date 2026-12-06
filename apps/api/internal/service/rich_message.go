package service

import (
	"encoding/json"
	"io"
	"net/url"
	"slices"
	"strings"
	"unicode"
)

const richPrefix = "~skillconnect.rich.v1~\n"

type richMark struct {
	Type  string         `json:"type"`
	Attrs map[string]any `json:"attrs,omitempty"`
}
type richNode struct {
	Type    string         `json:"type"`
	Text    string         `json:"text,omitempty"`
	Attrs   map[string]any `json:"attrs,omitempty"`
	Marks   []richMark     `json:"marks,omitempty"`
	Content []richNode     `json:"content,omitempty"`
}

type MessageMention struct{ ID, Label string }

var blocks = []string{"paragraph", "blockquote", "bulletList", "orderedList", "horizontalRule", "codeBlock", "snippet"}
var languages = []string{"text", "javascript", "typescript", "go", "sql", "json", "shell"}

func stringAttr(values map[string]any, key string) string {
	s, _ := values[key].(string)
	return s
}

func knownLink(s string) bool {
	if len(s) > 500 || strings.IndexFunc(s, func(r rune) bool { return unicode.IsControl(r) || unicode.IsSpace(r) || r == 92 }) >= 0 {
		return false
	}
	u, e := url.Parse(s)
	return e == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Hostname() != "" && u.User == nil
}

func validNode(n richNode, allowed []string, depth int, hasContent *bool) bool {
	if depth > 12 || !slices.Contains(allowed, n.Type) {
		return false
	}
	if n.Type != "text" && (n.Text != "" || len(n.Marks) > 0) {
		return false
	}
	children := blocks
	empty := false
	switch n.Type {
	case "text":
		if n.Text == "" || strings.ContainsRune(n.Text, 0) || len(n.Attrs) > 0 || len(n.Content) > 0 || len(n.Marks) > 6 {
			return false
		}
		for _, m := range n.Marks {
			if m.Type == "link" {
				if len(m.Attrs) != 1 || !knownLink(stringAttr(m.Attrs, "href")) {
					return false
				}
			} else if !slices.Contains([]string{"bold", "italic", "underline", "strike", "code"}, m.Type) || len(m.Attrs) > 0 {
				return false
			}
		}
		*hasContent = *hasContent || strings.TrimSpace(n.Text) != ""
		return true
	case "mention", "snippet":
		*hasContent = true
		if len(n.Content) > 0 {
			return false
		}
		if n.Type == "mention" {
			label, id := stringAttr(n.Attrs, "label"), stringAttr(n.Attrs, "id")
			return len(n.Attrs) == 2 && idPattern.MatchString(id) && id == strings.ToLower(id) && len([]rune(label)) <= 150 && strings.TrimSpace(label) != "" && !strings.ContainsRune(label, 0)
		}
		title, ok := n.Attrs["title"].(string)
		code := stringAttr(n.Attrs, "code")
		return len(n.Attrs) == 3 && ok && len([]rune(title)) <= 120 && strings.TrimSpace(code) != "" && !strings.ContainsRune(title+code, 0) && slices.Contains(languages, stringAttr(n.Attrs, "language"))
	case "horizontalRule", "hardBreak":
		*hasContent = *hasContent || n.Type == "horizontalRule"
		return len(n.Attrs) == 0 && len(n.Content) == 0
	case "paragraph":
		children = []string{"text", "mention", "hardBreak"}
		empty = true
	case "codeBlock":
		children = []string{"text"}
		empty = true
	case "orderedList", "bulletList":
		children = []string{"listItem"}
	case "listItem":
		if len(n.Content) == 0 || n.Content[0].Type != "paragraph" {
			return false
		}
	}
	switch n.Type {
	case "orderedList":
		start, _ := n.Attrs["start"].(float64)
		if len(n.Attrs) != 1 || start < 1 || start > 9999 || float64(int(start)) != start {
			return false
		}
	case "codeBlock":
		if len(n.Attrs) > 0 && (len(n.Attrs) != 1 || !slices.Contains(languages, stringAttr(n.Attrs, "language"))) {
			return false
		}
	default:
		if len(n.Attrs) > 0 {
			return false
		}
	}
	if !empty && len(n.Content) == 0 {
		return false
	}
	for _, child := range n.Content {
		if (n.Type == "codeBlock" && len(child.Marks) > 0) || !validNode(child, children, depth+1, hasContent) {
			return false
		}
	}
	return true
}

func parseRichMessage(body string) (richNode, bool) {
	var n richNode
	data, ok := strings.CutPrefix(body, richPrefix)
	if !ok {
		return n, false
	}
	decoder := json.NewDecoder(strings.NewReader(data))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&n) != nil || decoder.Decode(new(any)) != io.EOF {
		return n, false
	}
	content := false
	valid := validNode(n, []string{"doc"}, 0, &content)
	return n, valid && content
}

func walkMentions(n *richNode, visit func(*richNode, MessageMention)) {
	if n.Type == "mention" {
		visit(n, MessageMention{ID: stringAttr(n.Attrs, "id"), Label: stringAttr(n.Attrs, "label")})
	}
	for i := range n.Content {
		walkMentions(&n.Content[i], visit)
	}
}

func MessageMentions(body string) []MessageMention {
	n, ok := parseRichMessage(body)
	if !ok {
		return nil
	}
	var result []MessageMention
	walkMentions(&n, func(_ *richNode, m MessageMention) {
		if !slices.Contains(result, m) {
			result = append(result, m)
		}
	})
	return result
}

// PersonalMessagePreview flattens formatted content for private personal lists.
func PersonalMessagePreview(body string) string {
	if root, ok := parseRichMessage(body); ok {
		var text strings.Builder
		var appendText func(richNode)
		appendText = func(node richNode) {
			switch node.Type {
			case "text":
				text.WriteString(node.Text)
			case "mention":
				text.WriteString("@" + stringAttr(node.Attrs, "label"))
			case "snippet":
				text.WriteString(stringAttr(node.Attrs, "title") + " " + stringAttr(node.Attrs, "code"))
			case "hardBreak", "horizontalRule":
				text.WriteByte(' ')
			}
			for _, child := range node.Content {
				appendText(child)
			}
			if node.Type == "paragraph" || node.Type == "codeBlock" {
				text.WriteByte(' ')
			}
		}
		appendText(root)
		body = text.String()
	}
	preview := []rune(strings.Join(strings.Fields(body), " "))
	if len(preview) > 320 {
		return string(preview[:319]) + "…"
	}
	return string(preview)
}

// Forwarding preserves formatting while omitting structured source member references.
func ForwardMessageBody(body string) (string, error) {
	n, ok := parseRichMessage(body)
	if !ok {
		return body, nil
	}
	changed := false
	walkMentions(&n, func(node *richNode, m MessageMention) {
		*node = richNode{Type: "text", Text: "@" + m.Label}
		changed = true
	})
	if !changed {
		return body, nil
	}
	var out strings.Builder
	out.WriteString(richPrefix)
	encoder := json.NewEncoder(&out)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(n); err != nil {
		return "", err
	}
	result := strings.TrimSuffix(out.String(), "\n")
	return result, validateMessageBody(result)
}
