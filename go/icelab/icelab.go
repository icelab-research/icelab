// package icelab provides the ice lab ingest and search client.
package icelab

import (
	"net/http"

	legacy "github.com/icelab-research/icelab/go"
)

// aliases preserve type identity with clients using the original import path.
type (
	TaskStatus               = legacy.TaskStatus
	PageInfo                 = legacy.PageInfo
	Asset                    = legacy.Asset
	AssetListResponse        = legacy.AssetListResponse
	IngestRequest            = legacy.IngestRequest
	IngestResponse           = legacy.IngestResponse
	Task                     = legacy.Task
	SearchRequest            = legacy.SearchRequest
	SearchResult             = legacy.SearchResult
	SearchResponse           = legacy.SearchResponse
	Prefix                   = legacy.Prefix
	PrefixListResponse       = legacy.PrefixListResponse
	Monitor                  = legacy.Monitor
	MonitorListResponse      = legacy.MonitorListResponse
	CreateMonitorRequest     = legacy.CreateMonitorRequest
	UpdateMonitorRequest     = legacy.UpdateMonitorRequest
	MonitorEvent             = legacy.MonitorEvent
	MonitorEventListResponse = legacy.MonitorEventListResponse
	AlertOptions             = legacy.AlertOptions
	Client                   = legacy.Client
	AlertHandle              = legacy.AlertHandle
	Error                    = legacy.Error
	PollTimeoutError         = legacy.PollTimeoutError
)

const (
	TaskStatusPending  = legacy.TaskStatusPending
	TaskStatusIndexing = legacy.TaskStatusIndexing
	TaskStatusReady    = legacy.TaskStatusReady
	TaskStatusFailed   = legacy.TaskStatusFailed
)

// new creates an ice lab client with the default http transport.
func New(baseURL, apiKey string) *Client {
	return legacy.New(baseURL, apiKey)
}

// newwithhttpclient creates an ice lab client with a caller-owned transport.
func NewWithHTTPClient(baseURL, apiKey string, httpClient *http.Client) *Client {
	return legacy.NewWithHTTPClient(baseURL, apiKey, httpClient)
}
