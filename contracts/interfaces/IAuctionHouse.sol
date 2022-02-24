// SPDX-License-Identifier: MIT
pragma solidity ^0.8.11;

interface IAuctionHouse {
    struct Auction {
        address seller;
        address nftContract;
        uint256 tokenId;
        uint256 biddingEnd;
        uint256 revealEnd;
        address highestBidder;
        uint256 highestBid;
        bool finalized;
    }

    struct Bid {
        bytes32 blindedBid;
        uint256 deposit; // ETH sent during reveal
        bool revealed;
    }

    event AuctionCreated(
        uint256 indexed auctionId,
        address indexed seller,
        address nftContract,
        uint256 tokenId,
        uint256 biddingEnd,
        uint256 revealEnd
    );

    event BidCommitted(uint256 indexed auctionId, address indexed bidder);

    event BidRevealed(
        uint256 indexed auctionId,
        address indexed bidder,
        uint256 amount
    );

    event AuctionFinalized(
        uint256 indexed auctionId,
        address winner,
        uint256 amount
    );

    event Withdrawal(
        uint256 indexed auctionId,
        address indexed bidder,
        uint256 amount
    );

    function createAuction(
        address nftContract,
        uint256 tokenId,
        uint256 biddingDuration,
        uint256 revealDuration
    ) external returns (uint256);

    function commitBid(uint256 auctionId, bytes32 blindedBid) external;

    function revealBid(
        uint256 auctionId,
        uint256 amount,
        bytes32 secret
    ) external payable;

    function finalize(uint256 auctionId) external;

    function withdraw(uint256 auctionId) external;

    function getBidHash(uint256 amount, bytes32 secret)
        external
        pure
        returns (bytes32);
}
