package main

// A small client for Todo's MCP endpoint (/api/mcp): stateless JSON-RPC 2.0
// over POST, authenticated with a personal token (todo_live_…). Every call is
// a tools/call whose result carries the tool's JSON in content[0].text.

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"time"
)

// Task is the part of a task the desktop app shows and edits.
type Task struct {
	ID          string     `json:"id"`
	ProjectID   *string    `json:"projectId"`
	ParentID    *string    `json:"parentId"`
	Title       string     `json:"title"`
	Notes       string     `json:"notes"`
	DueDate     *string    `json:"dueDate"`
	DueTime     *string    `json:"dueTime"`
	DueWeek     *string    `json:"dueWeek"`
	Priority    string     `json:"priority"`
	Status      string     `json:"status"`
	Completed   bool       `json:"completed"`
	Position    float64    `json:"position"`
	CreatedAt   int64      `json:"createdAt"`
	CompletedAt int64      `json:"completedAt"`
	TagIDs      []string   `json:"tagIds"`
	Tags        []string   `json:"tags"`
	ChildTotal  int        `json:"childTotal"`
	ChildDone   int        `json:"childDone"`
	SubtaskDone int        `json:"subtaskDone"`
	SubtaskAll  int        `json:"subtaskTotal"`
	Reminders   []Reminder `json:"reminders"`
	Links       []Link     `json:"links"`
	BlockedBy   []string   `json:"blockedBy"`
	Related     []string   `json:"related"`
	Blocked     bool       `json:"blocked"`
}

// Reminder is a task's reminder: minutes before it's due, or an instant.
type Reminder struct {
	Type          string `json:"type"`
	MinutesBefore *int   `json:"minutesBefore,omitempty"`
	At            string `json:"at,omitempty"`
}

// Link is a URL attached to a task.
type Link struct {
	ID    string `json:"id"`
	URL   string `json:"url"`
	Title string `json:"title"`
}

// ChecklistItem is a line of a task's checklist (MCP calls them subtasks).
type ChecklistItem struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Completed bool   `json:"completed"`
}

// TaskDetail is what get_task adds to a task: its checklist and links.
type TaskDetail struct {
	Task
	Subtasks []ChecklistItem `json:"subtasks"`
}

// Project is a project as list_projects returns it.
type Project struct {
	ID       string  `json:"id"`
	ParentID *string `json:"parentId"`
	Name     string  `json:"name"`
	Color    string  `json:"color"`
	Icon     string  `json:"icon"`
	Archived bool    `json:"archived"`
	Position float64 `json:"position"`
}

// Tag is a tag as list_tags returns it.
type Tag struct {
	ID        string  `json:"id"`
	Name      string  `json:"name"`
	Color     string  `json:"color"`
	ProjectID *string `json:"projectId"`
}

// Account is who the token belongs to, from whoami.
type Account struct {
	Name  string `json:"name"`
	Email string `json:"email"`
}

// backend is what the app needs from the server, so tests can stand in for it.
type backend interface {
	Whoami(ctx context.Context) (Account, error)
	ListProjects(ctx context.Context) ([]Project, error)
	ListTags(ctx context.Context) ([]Tag, error)
	ListOpenTasks(ctx context.Context) ([]Task, error)
	CreateTask(ctx context.Context, args map[string]any) (Task, error)
	UpdateTask(ctx context.Context, id string, fields map[string]any) (Task, error)
	SetDone(ctx context.Context, id string, done bool) (Task, error)
	DeleteTask(ctx context.Context, id string) error
	// BulkUpdate applies several update_task patches in one request and
	// returns the indexes that failed, with why.
	BulkUpdate(ctx context.Context, patches []map[string]any) (map[int]string, error)
	// Call runs any other tool, decoding its result into out.
	Call(ctx context.Context, tool string, args map[string]any, out any) error
	// REST calls an account endpoint under /api/v1 (tokens, chat threads).
	REST(ctx context.Context, method, path string, body, out any) error
	// Chat runs one assistant turn, handing each streamed event to emit.
	Chat(ctx context.Context, body map[string]any, emit func(ChatEvent)) error
	StopChat(ctx context.Context, threadID, requestID string) error
}

// ChatPart is a piece of a message: text, or a tool call's chip.
type ChatPart struct {
	Type        string   `json:"type"` // text | tool
	Text        string   `json:"text,omitempty"`
	ID          string   `json:"id,omitempty"`
	Name        string   `json:"name,omitempty"`
	Status      string   `json:"status,omitempty"` // running | done | error | approval | declined
	Label       string   `json:"label,omitempty"`
	Items       []string `json:"items,omitempty"`
	Destructive bool     `json:"destructive,omitempty"`
	TaskIDs     []string `json:"taskIds,omitempty"`
	Changed     bool     `json:"changed,omitempty"`
}

// ChatMessage is one message of a conversation.
type ChatMessage struct {
	ID    string     `json:"id"`
	Role  string     `json:"role"`
	Parts []ChatPart `json:"parts"`
	Ended string     `json:"ended,omitempty"`
}

// ChatThread is a conversation, with its messages when opened.
type ChatThread struct {
	ID          string        `json:"id"`
	Title       string        `json:"title"`
	UpdatedAt   int64         `json:"updatedAt"`
	Messages    []ChatMessage `json:"messages,omitempty"`
	Interrupted bool          `json:"interrupted,omitempty"`
}

// Client talks to one Todo server with one token.
type Client struct {
	BaseURL string
	Token   string
	HTTP    *http.Client
	nextID  atomic.Int64
}

func NewClient(baseURL, token string) *Client {
	return &Client{
		BaseURL: strings.TrimRight(baseURL, "/"),
		Token:   token,
		HTTP:    &http.Client{Timeout: 30 * time.Second},
	}
}

// ErrUnauthorized means the server turned the token down.
var ErrUnauthorized = errors.New("the server turned the token down")

type rpcRequest struct {
	JSONRPC string `json:"jsonrpc"`
	ID      int64  `json:"id"`
	Method  string `json:"method"`
	Params  any    `json:"params,omitempty"`
}

type rpcResponse struct {
	Result *struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
		IsError bool `json:"isError"`
	} `json:"result"`
	Error *struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

// Call runs one tool and decodes its JSON result into out (nil to ignore it).
func (c *Client) Call(ctx context.Context, tool string, args map[string]any, out any) error {
	return c.call(ctx, tool, args, out)
}

// call runs one tool and decodes its JSON result into out (nil to ignore it).
func (c *Client) call(ctx context.Context, tool string, args map[string]any, out any) error {
	if args == nil {
		args = map[string]any{}
	}
	body, err := json.Marshal(rpcRequest{
		JSONRPC: "2.0",
		ID:      c.nextID.Add(1),
		Method:  "tools/call",
		Params:  map[string]any{"name": tool, "arguments": args},
	})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+"/api/mcp", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.Token)
	res, err := c.HTTP.Do(req)
	if err != nil {
		return fmt.Errorf("couldn't reach %s: %w", c.BaseURL, err)
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 32<<20))
	if err != nil {
		return err
	}
	if res.StatusCode == http.StatusUnauthorized {
		return ErrUnauthorized
	}
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("%s answered %d", c.BaseURL, res.StatusCode)
	}
	var rpc rpcResponse
	if err := json.Unmarshal(raw, &rpc); err != nil {
		return fmt.Errorf("unexpected answer from %s: %w", c.BaseURL, err)
	}
	if rpc.Error != nil {
		return errors.New(rpc.Error.Message)
	}
	if rpc.Result == nil || len(rpc.Result.Content) == 0 {
		return fmt.Errorf("%s: empty result", tool)
	}
	text := rpc.Result.Content[0].Text
	if rpc.Result.IsError {
		return errors.New(strings.TrimPrefix(text, "Error: "))
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal([]byte(text), out)
}

func (c *Client) Whoami(ctx context.Context) (Account, error) {
	var out Account
	err := c.call(ctx, "whoami", nil, &out)
	return out, err
}

func (c *Client) ListTags(ctx context.Context) ([]Tag, error) {
	var out []Tag
	err := c.call(ctx, "list_tags", nil, &out)
	return out, err
}

func (c *Client) ListProjects(ctx context.Context) ([]Project, error) {
	var out []Project
	err := c.call(ctx, "list_projects", nil, &out)
	return out, err
}

func (c *Client) ListOpenTasks(ctx context.Context) ([]Task, error) {
	var out []Task
	err := c.call(ctx, "list_tasks", map[string]any{"completed": false, "limit": 500}, &out)
	return out, err
}

func (c *Client) CreateTask(ctx context.Context, args map[string]any) (Task, error) {
	var out Task
	err := c.call(ctx, "create_task", args, &out)
	return out, err
}

func (c *Client) UpdateTask(ctx context.Context, id string, fields map[string]any) (Task, error) {
	args := map[string]any{"id": id}
	for k, v := range fields {
		args[k] = v
	}
	var out Task
	err := c.call(ctx, "update_task", args, &out)
	return out, err
}

func (c *Client) SetDone(ctx context.Context, id string, done bool) (Task, error) {
	var out Task
	err := c.call(ctx, "complete_task", map[string]any{"id": id, "completed": done}, &out)
	return out, err
}

func (c *Client) DeleteTask(ctx context.Context, id string) error {
	return c.call(ctx, "delete_task", map[string]any{"id": id}, nil)
}

func (c *Client) BulkUpdate(ctx context.Context, patches []map[string]any) (map[int]string, error) {
	var out struct {
		Errors []struct {
			Index int    `json:"index"`
			Error string `json:"error"`
		} `json:"errors"`
	}
	if err := c.call(ctx, "bulk_update_tasks", map[string]any{"tasks": patches}, &out); err != nil {
		return nil, err
	}
	failed := map[int]string{}
	for _, e := range out.Errors {
		failed[e.Index] = e.Error
	}
	return failed, nil
}

// REST calls one of /api/v1's account endpoints (tokens, chat threads).
func (c *Client) REST(ctx context.Context, method, path string, body, out any) error {
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.BaseURL+"/api/v1/"+path, rd)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.Token)
	res, err := c.HTTP.Do(req)
	if err != nil {
		return fmt.Errorf("couldn't reach %s: %w", c.BaseURL, err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 32<<20))
	if res.StatusCode == http.StatusUnauthorized {
		return ErrUnauthorized
	}
	if res.StatusCode >= 300 {
		var e struct {
			Error string `json:"error"`
		}
		if json.Unmarshal(raw, &e) == nil && e.Error != "" {
			return errors.New(e.Error)
		}
		return fmt.Errorf("%s answered %d", c.BaseURL, res.StatusCode)
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(raw, out)
}

// ChatEvent is one server-sent event of an assistant reply (src/lib/chat.ts).
type ChatEvent struct {
	Type    string    `json:"type"` // text | tool | end | error | sync
	Delta   string    `json:"delta,omitempty"`
	Part    *ChatPart `json:"part,omitempty"`
	Reason  string    `json:"reason,omitempty"`
	Message string    `json:"message,omitempty"`
}

// Chat runs one assistant turn: POST /api/chat, then each event as it streams.
func (c *Client) Chat(ctx context.Context, body map[string]any, emit func(ChatEvent)) error {
	b, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+"/api/chat", bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.Token)
	stream := &http.Client{} // no timeout: a turn can run for minutes
	res, err := stream.Do(req)
	if err != nil {
		return fmt.Errorf("couldn't reach %s: %w", c.BaseURL, err)
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusUnauthorized {
		return ErrUnauthorized
	}
	if res.StatusCode != http.StatusOK {
		var e struct {
			Error string `json:"error"`
		}
		raw, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
		if json.Unmarshal(raw, &e) == nil && e.Error != "" {
			return errors.New(e.Error)
		}
		return fmt.Errorf("%s answered %d", c.BaseURL, res.StatusCode)
	}
	sc := bufio.NewScanner(res.Body)
	sc.Buffer(make([]byte, 0, 64<<10), 8<<20)
	for sc.Scan() {
		line := sc.Text()
		data, ok := strings.CutPrefix(line, "data: ")
		if !ok {
			continue
		}
		var ev ChatEvent
		if json.Unmarshal([]byte(data), &ev) == nil {
			emit(ev)
		}
	}
	return sc.Err()
}

// StopChat asks the server to stop a reply (DELETE /api/chat).
func (c *Client) StopChat(ctx context.Context, threadID, requestID string) error {
	b, _ := json.Marshal(map[string]string{"threadId": threadID, "requestId": requestID})
	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, c.BaseURL+"/api/chat", bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.Token)
	res, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	res.Body.Close()
	return nil
}
