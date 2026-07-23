// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/access/Ownable.sol";

/// @title ProvenanceRegistry
/// @notice Tracks authenticity + ownership history for physical luxury goods.
/// @dev V1 design goal: simple, cheap to mint, easy to verify via a public link/QR code.
contract ProvenanceRegistry is Ownable {
    uint256 private _itemIds;

    struct Item {
        uint256 id;
        string brand;          // e.g. "Rolex"
        string model;          // e.g. "Submariner 116610LN"
        string serialHash;     // hash of serial number, NOT raw serial (privacy)
        string metadataURI;    // IPFS/HTTPS link: photos, purchase docs, condition report
        address mintedBy;      // original verifier/seller who created the record
        uint256 mintedAt;
        bool flaggedCounterfeit; // allows registry admin or verified partners to flag
    }

    struct OwnershipRecord {
        address owner;
        uint256 timestamp;
        string note; // optional: "Sold via [platform]", "Verified at [partner]", etc.
    }

    mapping(uint256 => Item) public items;
    mapping(uint256 => OwnershipRecord[]) private _ownershipHistory;
    mapping(address => bool) public authorizedVerifiers;

    event ItemRegistered(uint256 indexed itemId, address indexed mintedBy, string brand, string model);
    event OwnershipTransferred(uint256 indexed itemId, address indexed from, address indexed to, string note);
    event ItemFlagged(uint256 indexed itemId, address indexed flaggedBy);
    event VerifierUpdated(address indexed verifier, bool authorized);

    modifier onlyVerifier() {
        require(authorizedVerifiers[msg.sender] || msg.sender == owner(), "Not an authorized verifier");
        _;
    }

    constructor() Ownable(msg.sender) {
        authorizedVerifiers[msg.sender] = true;
    }

    function registerItem(
        string calldata brand,
        string calldata model,
        string calldata serialHash,
        string calldata metadataURI,
        address initialOwner
    ) external onlyVerifier returns (uint256) {
        _itemIds += 1;
        uint256 newId = _itemIds;

        items[newId] = Item({
            id: newId,
            brand: brand,
            model: model,
            serialHash: serialHash,
            metadataURI: metadataURI,
            mintedBy: msg.sender,
            mintedAt: block.timestamp,
            flaggedCounterfeit: false
        });

        _ownershipHistory[newId].push(OwnershipRecord({
            owner: initialOwner,
            timestamp: block.timestamp,
            note: "Initial registration"
        }));

        emit ItemRegistered(newId, msg.sender, brand, model);
        return newId;
    }

    function transferOwnership(uint256 itemId, address newOwner, string calldata note) external {
        require(items[itemId].id != 0, "Item does not exist");
        address currentOwner = getCurrentOwner(itemId);
        require(
            msg.sender == currentOwner || authorizedVerifiers[msg.sender],
            "Not current owner or authorized verifier"
        );

        _ownershipHistory[itemId].push(OwnershipRecord({
            owner: newOwner,
            timestamp: block.timestamp,
            note: note
        }));

        emit OwnershipTransferred(itemId, currentOwner, newOwner, note);
    }

    function flagCounterfeit(uint256 itemId) external onlyVerifier {
        require(items[itemId].id != 0, "Item does not exist");
        items[itemId].flaggedCounterfeit = true;
        emit ItemFlagged(itemId, msg.sender);
    }

    function setVerifier(address verifier, bool authorized) external onlyOwner {
        authorizedVerifiers[verifier] = authorized;
        emit VerifierUpdated(verifier, authorized);
    }

    function getCurrentOwner(uint256 itemId) public view returns (address) {
        OwnershipRecord[] storage history = _ownershipHistory[itemId];
        require(history.length > 0, "No ownership history");
        return history[history.length - 1].owner;
    }

    function getOwnershipHistory(uint256 itemId) external view returns (OwnershipRecord[] memory) {
        return _ownershipHistory[itemId];
    }

    function getItem(uint256 itemId) external view returns (Item memory) {
        return items[itemId];
    }

    function totalItems() external view returns (uint256) {
        return _itemIds;
    }
}